import { App, Tags } from 'aws-cdk-lib';
import { BlanketRunStack } from '../lib/stack.ts';

const app = new App();
const ctx = (key: string) => String(app.node.tryGetContext(key) ?? '');

new BlanketRunStack(app, 'BlanketRun', {
  // Region from your AWS profile (we use ap-south-1, Mumbai: closest to Lucknow). Account from your credentials.
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1' },
  description: 'Blanket Run: winter blanket and jacket deliveries to night shelters (hackathon)',
  demoTools: ctx('demoTools') === 'true',
  claimTtlSeconds: Number(ctx('claimTtlSeconds') || 2700),
});

Tags.of(app).add('project', 'blanketrun');
