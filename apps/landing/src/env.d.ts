/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

declare module "*.js?url" {
  const src: string;
  export default src;
}
