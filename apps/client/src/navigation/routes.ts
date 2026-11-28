import type { IconName } from "../components/icons";
import type { Message } from "../i18n";

export type Page =
  | "captain"
  | "requirements"
  | "tasks"
  | "knowledge"
  | "chat"
  | "routines"
  | "plugins"
  | "settings"
  | "pending"
  | "more"
  | "onboard";

export type Destination = readonly [Page, Message, IconName];

/** Primary workbench routes beside Captain in the simplified desktop navigation. */
export const primarySections: Destination[] = [
  ["requirements", "requirements", "requirements"],
  ["tasks", "tasks", "tasks"],
  ["knowledge", "knowledge", "book"],
];

/** Tablet primary rail routes below Captain (Groups live under Chat on tablet). */
export const tabletSections: Destination[] = [
  ["requirements", "requirements", "requirements"],
  ["tasks", "tasks", "tasks"],
  ["knowledge", "knowledge", "book"],
  ["chat", "chat", "chat"],
];

/** Secondary operations and extension routes, tucked out of primary navigation. */
export const secondarySections: Destination[] = [
  ["routines", "routines", "routines"],
  ["plugins", "plugins", "plugins"],
];

export interface Navigation {
  page: Page;
  onNavigate: (page: Page) => void;
}
