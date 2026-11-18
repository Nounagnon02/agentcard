/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CHAIN_ID?: string;
  readonly VITE_RPC_URL?: string;
  readonly VITE_EXPLORER_URL?: string;
  readonly VITE_VAULT_ADDRESS?: string;
  readonly VITE_SUPPLIER_REGISTRY?: string;
  readonly VITE_INVOICE_REGISTRY?: string;
  readonly VITE_SERVICE_REGISTRY?: string;
  readonly VITE_TUSD8?: string;
  readonly VITE_FROM_BLOCK?: string;
  readonly VITE_GATEWAY_URL?: string;
  readonly VITE_AGENT_API_URL?: string;
  readonly VITE_DEFAULT_CARD_ID?: string;
  readonly VITE_DEFAULT_SERVICE_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
