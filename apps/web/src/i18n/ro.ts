import type { MessageKey } from "./en.ts";
import { coreRo } from "./ro-core.ts";
import { enrichSectionsRo } from "./ro-enrich.ts";
import { uiRo } from "./ro-ui.ts";
import { publicRo } from "./ro-public.ts";
import { accountRo } from "./ro-account.ts";
import { basecvRo } from "./ro-basecv.ts";
import { jobsRo } from "./ro-jobs.ts";
import { tailorRo } from "./ro-tailor.ts";
import { cvsRo } from "./ro-cvs.ts";
import { flowRo } from "./ro-flow.ts";

/**
 * Romanian UI copy: every key English has. Each flow has its own `ro-<flow>.ts` with exactly the keys of its
 * `en-<flow>.ts`; the keys `en.ts` defines itself are in `ro-core.ts`. The type makes a text added in English
 * without its Romanian a compile error, so the two languages stay level.
 */
export const ro: Record<MessageKey, string> = {
  ...coreRo,
  ...enrichSectionsRo,
  ...uiRo,
  ...publicRo,
  ...accountRo,
  ...basecvRo,
  ...jobsRo,
  ...tailorRo,
  ...cvsRo,
  ...flowRo,
};
