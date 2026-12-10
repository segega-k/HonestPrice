/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Yandex Maps JavaScript API key (frontend/.env.local); live traffic in the «Дороги» mode. */
  readonly VITE_YANDEX_MAPS_API_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
