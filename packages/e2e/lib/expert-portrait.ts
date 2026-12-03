import { readFileSync } from "node:fs";

/**
 * A neutral portrait for a test expert's registry photo (012): a grey
 * head-and-shoulders silhouette at portrait size (480×600 PNG), no real
 * person — so a slot's option cards, closing screen and Stage-B captures show
 * a photo the way a real expert's does. Base64, for the multipart `photo` part
 * a Playwright `page.evaluate` builds in the browser.
 */
export const EXPERT_PORTRAIT_PNG_BASE64: string = readFileSync(
  new URL("../fixtures/expert-portrait.png", import.meta.url),
).toString("base64");
