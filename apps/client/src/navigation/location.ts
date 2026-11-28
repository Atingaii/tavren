import type { Page } from "./routes";
import { platform, UrlScheme } from "nsh";

export type ReturnOrigin = "captain" | "requirements" | "chat" | "pending";

export interface WorkspaceLocation {
  page: Page;
  /** True when the browser landed on `/` without legacy `?conversation=` or `?settings=update`. */
  isRoot?: boolean;
  update?: boolean;
  conversation: string;
  task: string;
  requirement: string;
  revision?: number;
  knowledgeSlug: string;
  knowledgeProject?: string;
  from?: ReturnOrigin;
  fromId?: string;
}

export interface WorkspaceRoute {
  page: Page;
  conversation?: string;
  task?: string;
  requirement?: string;
  revision?: number;
  knowledgeSlug?: string;
  knowledgeProject?: string;
  from?: ReturnOrigin;
  fromId?: string;
}

const pages: readonly Page[] = [
  "captain",
  "requirements",
  "tasks",
  "knowledge",
  "chat",
  "routines",
  "plugins",
  "settings",
  "pending",
  "more",
  "onboard",
];

const origins: readonly ReturnOrigin[] = [
  "captain",
  "requirements",
  "chat",
  "pending",
];

function decodeSegment(segment: string | undefined): string {
  if (!segment) return "";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function parseRevision(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseOrigin(value: string | null): ReturnOrigin | undefined {
  return origins.find((candidate) => candidate === value);
}

/** Pure URL parser for web deep links, refresh recovery, and browser Back/Forward. */
export function parseWorkspaceUrl(href: string): WorkspaceLocation {
  const url = new URL(href);
  const segments = url.pathname.split("/").filter(Boolean);
  const first = segments[0];
  const second = decodeSegment(segments[1]);
  const conversation = url.searchParams.get("conversation") ?? "";
  const taskParam = url.searchParams.get("task") ?? "";
  const revision = parseRevision(url.searchParams.get("rev"));
  const projectParam = url.searchParams.get("project") ?? undefined;
  const from = parseOrigin(url.searchParams.get("from"));
  const fromId = url.searchParams.get("fromId") ?? undefined;

  if (url.searchParams.get("settings") === "update") {
    return {
      page: "settings",
      update: true,
      conversation: "",
      task: "",
      requirement: "",
      knowledgeSlug: "",
    };
  }

  if (!first) {
    if (conversation) {
      return {
        page: "chat",
        conversation,
        task: taskParam,
        requirement: "",
        knowledgeSlug: "",
      };
    }
    return {
      page: "captain",
      isRoot: true,
      conversation: "",
      task: taskParam,
      requirement: "",
      knowledgeSlug: "",
    };
  }

  if (first === "tasks") {
    return {
      page: "tasks",
      conversation: "",
      task: second || taskParam,
      requirement: "",
      knowledgeSlug: "",
      from,
      fromId,
    };
  }

  if (first === "requirements") {
    return {
      page: "requirements",
      conversation: "",
      task: "",
      requirement: second,
      revision,
      knowledgeSlug: "",
      from,
    };
  }

  if (first === "knowledge") {
    const slug = segments
      .slice(1)
      .map((segment) => decodeSegment(segment))
      .filter(Boolean)
      .join("/");
    return {
      page: "knowledge",
      conversation: "",
      task: "",
      requirement: "",
      knowledgeSlug: slug,
      knowledgeProject: projectParam,
    };
  }

  if (first === "captain") {
    return {
      page: "captain",
      conversation: "",
      task: taskParam,
      requirement: "",
      knowledgeSlug: "",
    };
  }

  if (first === "chat") {
    return {
      page: "chat",
      conversation,
      task: taskParam,
      requirement: "",
      knowledgeSlug: "",
    };
  }

  const matched = pages.find((candidate) => candidate === first);
  return {
    page: matched ?? "captain",
    conversation: "",
    task: taskParam,
    requirement: "",
    knowledgeSlug: "",
  };
}

/** Pure URL builder preserving non-route query params (e.g. `?host=`) while updating path and route params. */
export function buildWorkspaceUrl(
  current: string,
  route: WorkspaceRoute,
): string {
  const url = new URL(current);
  url.searchParams.delete("conversation");
  url.searchParams.delete("task");
  url.searchParams.delete("rev");
  url.searchParams.delete("project");
  url.searchParams.delete("from");
  url.searchParams.delete("fromId");
  url.searchParams.delete("settings");

  switch (route.page) {
    case "captain":
      url.pathname = "/";
      if (route.task) url.searchParams.set("task", route.task);
      break;
    case "tasks":
      url.pathname = route.task
        ? `/tasks/${encodeURIComponent(route.task)}`
        : "/tasks";
      if (route.task && route.from) {
        url.searchParams.set("from", route.from);
        if (route.fromId) url.searchParams.set("fromId", route.fromId);
      }
      break;
    case "requirements":
      url.pathname = route.requirement
        ? `/requirements/${encodeURIComponent(route.requirement)}`
        : "/requirements";
      if (route.requirement && route.revision) {
        url.searchParams.set("rev", String(route.revision));
      }
      break;
    case "knowledge":
      url.pathname = route.knowledgeSlug
        ? `/knowledge/${route.knowledgeSlug
            .split("/")
            .filter(Boolean)
            .map((part) => encodeURIComponent(part))
            .join("/")}`
        : "/knowledge";
      if (route.knowledgeProject) {
        url.searchParams.set("project", route.knowledgeProject);
      }
      break;
    case "chat":
      url.pathname = "/chat";
      if (route.conversation) {
        url.searchParams.set("conversation", route.conversation);
      }
      if (route.task) url.searchParams.set("task", route.task);
      break;
    default:
      url.pathname = `/${route.page}`;
      break;
  }

  return url.href;
}

export function workspaceLocation(): WorkspaceLocation {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web") {
    return {
      page: "captain",
      isRoot: true,
      conversation: "",
      task: "",
      requirement: "",
      knowledgeSlug: "",
    };
  }
  return parseWorkspaceUrl(current);
}

export function link(
  next: Page | WorkspaceRoute,
  conversationId?: string,
  options?: { replace?: boolean },
) {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web") return;
  const route: WorkspaceRoute =
    typeof next === "string"
      ? { page: next, conversation: conversationId }
      : next;
  const targetHref = buildWorkspaceUrl(current, route);
  if (targetHref !== current) {
    UrlScheme.setUrl(targetHref, {
      history: options?.replace ? "replace" : "push",
    });
  }
}
