import type { StageDef } from "../types";
import { crossDocument, crossField, completeness, format } from "./checks";
import { classify, documentQuality, extract, intake } from "./documents";
import { decision, notify, priority } from "./outcome";
import { bankMatch, registry, risk } from "./verify";

/** The 14 stages of CLAUDE.md Section 8, in order. */
export const STAGES: StageDef[] = [
  intake,
  documentQuality,
  classify,
  extract,
  completeness,
  format,
  crossField,
  crossDocument,
  registry,
  bankMatch,
  risk,
  priority,
  decision,
  notify,
];
