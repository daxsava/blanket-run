/**
 * Everything Blanket Run needs in AWS, in one stack:
 *
 *   Cognito (volunteers sign up; `coordinators` group)            Amplify Hosting (React app, manual deploys)
 *        │ ID token (JWT)                                                │
 *        ▼                                                               ▼
 *   HTTP API ── JWT authorizer ──► api Lambda ──► DynamoDB (single table, Streams, TTL)
 *     └── /api/portal (magic link, no account, throttled)                 │ Streams (filtered)
 *                                                                         ▼
 *   EventBridge rate(1 min) ──► sweeper Lambda                stream Lambda: lease expiry + reroutes
 *
 * The claim and stock logic is plain Lambda code with direct DynamoDB calls (packages/core).
 */
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { CfnApp, CfnBranch } from 'aws-cdk-lib/aws-amplify';
import { CfnStage, CorsHttpMethod, HttpApi, HttpMethod } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { AccountRecovery, CfnUserPoolGroup, UserPool } from 'aws-cdk-lib/aws-cognito';
import { AttributeType, Billing, StreamViewType, TableV2 } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Architecture, FilterCriteria, FilterRule, Runtime, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { DynamoEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction, OutputFormat, type NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const apiSrc = (f: string) => path.join(root, 'packages/api/src', f);

export interface BlanketRunProps extends StackProps {
  demoTools: boolean;
  claimTtlSeconds: number;
}

export class BlanketRunStack extends Stack {
  constructor(scope: Construct, id: string, props: BlanketRunProps) {
    super(scope, id, props);

    // ---------- data: one table, two sparse GSIs, Streams for expiry + reroute, TTL on leases ----------
    const table = new TableV2(this, 'Table', {
      partitionKey: { name: 'PK', type: AttributeType.STRING },
      sortKey: { name: 'SK', type: AttributeType.STRING },
      billing: Billing.onDemand(),
      timeToLiveAttribute: 'ttl',
      dynamoStream: StreamViewType.NEW_AND_OLD_IMAGES,
      // Backups off for the hackathon so the demo costs $0. Turn on for real use.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: false },
      globalSecondaryIndexes: [
        { indexName: 'GSI1', partitionKey: { name: 'GSI1PK', type: AttributeType.STRING }, sortKey: { name: 'GSI1SK', type: AttributeType.STRING } },
        { indexName: 'GSI2', partitionKey: { name: 'GSI2PK', type: AttributeType.STRING }, sortKey: { name: 'GSI2SK', type: AttributeType.STRING } },
      ],
      // Hackathon stack: `cdk destroy` removes everything. Point-in-time recovery covers mistakes meanwhile.
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // ---------- identity: volunteers self-register; coordinators are a group ----------
    const userPool = new UserPool(this, 'Users', {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { fullname: { required: true, mutable: true } },
      passwordPolicy: { minLength: 8, requireSymbols: false, requireUppercase: false },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const client = userPool.addClient('Web', { authFlows: { userSrp: true }, generateSecret: false, preventUserExistenceErrors: true });
    new CfnUserPoolGroup(this, 'Coordinators', { userPoolId: userPool.userPoolId, groupName: 'coordinators', description: 'Race test, audit, magic links' });

    // ---------- hosting: Amplify app with manual (zip) deploys; SPA routes for /shelter and /admin ----------
    const app = new CfnApp(this, 'Web', {
      name: 'blanketrun',
      platform: 'WEB',
      customRules: [
        {
          source: '</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|webmanifest)$)([^.]+$)/>',
          target: '/index.html',
          status: '200',
        },
      ],
    });
    const branch = new CfnBranch(this, 'Main', { appId: app.attrAppId, branchName: 'main', stage: 'PRODUCTION', enableAutoBuild: false });
    const webUrl = `https://${branch.branchName}.${app.attrDefaultDomain}`;

    // ---------- compute ----------
    const fn = (id: string, entry: string, extra: Partial<NodejsFunctionProps> = {}) =>
      new NodejsFunction(this, id, {
        entry,
        handler: 'handler',
        runtime: Runtime.NODEJS_24_X,
        architecture: Architecture.ARM_64,
        memorySize: 1024, // more memory = more CPU = faster cold starts for the race demo
        timeout: Duration.seconds(25), // demo reset reseeds the table in one request
        projectRoot: root,
        depsLockFilePath: path.join(root, 'package-lock.json'),
        logGroup: new LogGroup(this, `${id}Logs`, { retention: RetentionDays.ONE_WEEK, removalPolicy: RemovalPolicy.DESTROY }),
        environment: {
          TABLE_NAME: table.tableName,
          CLAIM_TTL_SECONDS: String(props.claimTtlSeconds),
          WEATHER_MODE: 'live',
          DEMO_TOOLS: String(props.demoTools),
          WEB_URL: webUrl,
          NODE_OPTIONS: '--enable-source-maps',
          // AUTH_MODE is deliberately never set here: identity comes only from verified Cognito JWTs.
        },
        bundling: { minify: true, sourceMap: true, target: 'node24', format: OutputFormat.CJS },
        ...extra,
      });

    const apiFn = fn('Api', apiSrc('handler.ts'));
    const sweeperFn = fn('Sweeper', apiSrc('sweeper.ts'), { timeout: Duration.seconds(55) });
    const streamFn = fn('Stream', apiSrc('stream.ts'), { timeout: Duration.seconds(30) });
    for (const f of [apiFn, sweeperFn, streamFn]) table.grantReadWriteData(f);

    // Claim expiry path 2: sweeper every minute.
    new Rule(this, 'SweepEveryMinute', { schedule: Schedule.rate(Duration.minutes(1)), targets: [new LambdaFunction(sweeperFn)] });

    // Claim expiry path 3 (TTL backstop) + reroute evaluation. Filtered so only lease removals and need changes
    // invoke the function, not every write.
    streamFn.addEventSource(
      new DynamoEventSource(table, {
        startingPosition: StartingPosition.LATEST,
        batchSize: 10,
        bisectBatchOnError: true,
        retryAttempts: 5,
        reportBatchItemFailures: true,
        filters: [
          FilterCriteria.filter({ eventName: FilterRule.isEqual('REMOVE'), dynamodb: { Keys: { PK: { S: FilterRule.beginsWith('LEASE#') } } } }),
          FilterCriteria.filter({ eventName: FilterRule.or('INSERT', 'MODIFY'), dynamodb: { Keys: { SK: { S: FilterRule.beginsWith('NEED#') } } } }),
        ],
      }),
    );

    // ---------- HTTP API ----------
    const api = new HttpApi(this, 'HttpApi', {
      corsPreflight: {
        allowOrigins: [webUrl, 'http://localhost:5173'],
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST, CorsHttpMethod.OPTIONS],
        allowHeaders: ['authorization', 'content-type', 'idempotency-key', 'x-shelter-token'],
        maxAge: Duration.hours(1),
      },
    });
    const integration = new HttpLambdaIntegration('ApiIntegration', apiFn);
    const authorizer = new HttpJwtAuthorizer('Cognito', `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, {
      jwtAudience: [client.userPoolClientId],
    });

    // Shelter magic-link page: no account; the secret token in the request is the credential.
    api.addRoutes({ path: '/api/portal', methods: [HttpMethod.GET], integration });
    api.addRoutes({ path: '/api/portal/needs', methods: [HttpMethod.POST], integration });
    // Everything else needs a signed-in volunteer; coordinator routes also check the group in code.
    api.addRoutes({ path: '/api/{proxy+}', methods: [HttpMethod.GET, HttpMethod.POST], integration, authorizer });

    // Throttling: generous for the race demo (50 at once), tight on the unauthenticated portal.
    const stage = api.defaultStage!.node.defaultChild as CfnStage;
    stage.defaultRouteSettings = { throttlingBurstLimit: 200, throttlingRateLimit: 100 };
    stage.routeSettings = {
      'GET /api/portal': { throttlingBurstLimit: 10, throttlingRateLimit: 5 },
      'POST /api/portal/needs': { throttlingBurstLimit: 10, throttlingRateLimit: 5 },
    };

    // ---------- outputs (read by scripts/deploy-web.sh and the seed script) ----------
    new CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });
    new CfnOutput(this, 'WebUrl', { value: webUrl });
    new CfnOutput(this, 'AmplifyAppId', { value: app.attrAppId });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: client.userPoolClientId });
    new CfnOutput(this, 'TableName', { value: table.tableName });
    new CfnOutput(this, 'Region', { value: this.region });
  }
}
