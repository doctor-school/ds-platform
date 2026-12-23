import signIn from "../content/sign-in.json" with { type: "json" };
import registration from "../content/registration.json" with { type: "json" };
import account from "../content/account.json" with { type: "json" };
import adminAccess from "../content/admin-access.json" with { type: "json" };
import eventEditing from "../content/event-editing.json" with { type: "json" };
import eventStatus from "../content/event-status.json" with { type: "json" };
import broadcast from "../content/broadcast.json" with { type: "json" };
import eventRecordings from "../content/event-recordings.json" with { type: "json" };
import participants from "../content/participants.json" with { type: "json" };
import eventSearch from "../content/event-search.json" with { type: "json" };
import eventPage from "../content/event-page.json" with { type: "json" };
import eventSignup from "../content/event-signup.json" with { type: "json" };
import liveChat from "../content/live-chat.json" with { type: "json" };
import watching from "../content/watching.json" with { type: "json" };
import mail from "../content/mail.json" with { type: "json" };
import topics from "../content/topics.json" with { type: "json" };
import type { CapabilitySection } from "./schema";

/** One file per topic, keyed by the topic id. */
export const capabilityFiles: Record<string, readonly unknown[]> = {
  "sign-in": signIn,
  registration,
  account,
  "admin-access": adminAccess,
  "event-editing": eventEditing,
  "event-status": eventStatus,
  broadcast,
  "event-recordings": eventRecordings,
  participants,
  "event-search": eventSearch,
  "event-page": eventPage,
  "event-signup": eventSignup,
  "live-chat": liveChat,
  watching,
  mail,
};

export const topicSections: readonly CapabilitySection[] = topics;
