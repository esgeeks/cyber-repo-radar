/**
 * Data embedded in the prerendered HTML (<script id="crr-boot" type="application/json">): the first
 * page of Popular from the same sync the page was built with, and the time it was rendered. The app
 * starts from it, so the first client render matches the prerendered HTML exactly (hydration, no
 * jump). A JSON data block is not executed, so the strict CSP (script-src 'self') is unaffected.
 */
import type { Dataset } from './types';

export interface Boot {
  dataset: Dataset;
  /** Time used for relative dates ("5 minutes ago") in the prerendered HTML. */
  renderedAt: number;
}

export const BOOT_ELEMENT_ID = 'crr-boot';

let serverBoot: Boot | null = null;
let clientBoot: Boot | null | undefined;
let hydrating = false;

/** Used by the build-time renderer (src/entry-server.tsx). */
export function setServerBoot(boot: Boot | null): void {
  serverBoot = boot;
}

export function isBoot(value: unknown): value is Boot {
  const b = value as Boot;
  return Boolean(
    b &&
      typeof b.renderedAt === 'number' &&
      b.dataset?.meta?.schemaVersion === 1 &&
      b.dataset.meta.subset?.kind === 'popular' &&
      Array.isArray(b.dataset.repos),
  );
}

export function readBoot(): Boot | null {
  if (serverBoot) return serverBoot;
  if (clientBoot !== undefined) return clientBoot;
  clientBoot = null;
  if (typeof document === 'undefined') return null;
  try {
    const parsed: unknown = JSON.parse(document.getElementById(BOOT_ELEMENT_ID)?.textContent ?? 'null');
    if (isBoot(parsed)) clientBoot = parsed;
  } catch {
    /* no or invalid boot data: the app loads the JSON files instead */
  }
  return clientBoot;
}

/** Serializes boot data for a <script type="application/json"> block ("<" escaped so it cannot close the tag). */
export function serializeBoot(boot: Boot): string {
  return JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** True during the first client render over prerendered HTML: browser-only state must wait for an effect. */
export function isHydrating(): boolean {
  return hydrating;
}
export function setHydrating(value: boolean): void {
  hydrating = value;
}
