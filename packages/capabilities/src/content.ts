import signIn from "../content/sign-in.json";
import registration from "../content/registration.json";
import account from "../content/account.json";
import adminAccess from "../content/admin-access.json";
import eventEditing from "../content/event-editing.json";
import eventStatus from "../content/event-status.json";
import broadcast from "../content/broadcast.json";
import eventRecordings from "../content/event-recordings.json";
import participants from "../content/participants.json";
import eventSearch from "../content/event-search.json";
import eventPage from "../content/event-page.json";
import eventSignup from "../content/event-signup.json";
import liveChat from "../content/live-chat.json";
import watching from "../content/watching.json";
import mail from "../content/mail.json";
import topics from "../content/topics.json";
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
