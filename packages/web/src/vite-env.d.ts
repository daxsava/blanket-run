/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the HTTP API; empty locally (Vite proxies /api). */
  readonly VITE_API_URL?: string;
  /** "cognito" in the deployed build; anything else = local demo sign-in. */
  readonly VITE_AUTH?: string;
  readonly VITE_USER_POOL_ID?: string;
  readonly VITE_USER_POOL_CLIENT_ID?: string;
}
