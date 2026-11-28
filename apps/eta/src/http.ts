/**
 * Everything on the port that is not the socket: the built web, `/up` and `/version`.
 *
 * The web is one `index.html` and hashed files under `assets/`, in a directory or inside a
 * compiled host, and the routes live in the browser, so a path that is no file falls back to
 * `index.html` (`/workspace/tasks` is a page, not a missing file). The one path that never reaches
 * this file is `/ws`: the transport upgrades it before asking the host for anything.
 */
import type { BunFile } from "bun";
import { stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { embeddedFiles } from "./resources";

/** The immutable names the web build writes under `assets/` are the only ones safe to cache for good. */
const IMMUTABLE = "public, max-age=31536000, immutable";
const WEB_ENCODINGS = { br: ".br", gzip: ".gz" } as const;

/** The page's files, each at a path under `root`. */
interface WebFiles {
  root: string;
  file: (path: string) => Promise<BunFile | undefined>;
}

function directory(root: string): WebFiles {
  return {
    root,
    file: async (path) => {
      try {
        return (await stat(path)).isFile() ? Bun.file(path) : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * The page inside a compiled host. Its root is a path nothing reads, there for the same checks as
 * a directory's. A file inside an executable has lost its name, so it gets the type of its own.
 */
function embedded(files: Readonly<Record<string, string>>): WebFiles {
  const root = resolve("/web");
  return {
    root,
    file: async (path) => {
      const inside = files[relative(root, path).split(sep).join("/")];
      return inside === undefined
        ? undefined
        : Bun.file(inside, { type: Bun.file(path).type });
    },
  };
}

async function serveFile(
  web: WebFiles,
  path: string,
  file: BunFile,
  cache: string,
  acceptEncoding: string | null,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": cache,
    vary: "Accept-Encoding",
  });
  if (!acceptEncoding) return new Response(file, { headers });

  const quality = new Map<string, number>();
  for (const entry of acceptEncoding.toLowerCase().split(",")) {
    const match =
      /^([\w*.-]+)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/u.exec(
        entry.trim(),
      );
    if (match) quality.set(match[1]!, Number(match[2] ?? 1));
  }
  const rate = (coding: string) => quality.get(coding) ?? quality.get("*") ?? 0;
  const identity =
    quality.get("identity") ?? (quality.get("*") === 0 ? 0 : undefined);
  // Pick Brotli when the client rates both compressed siblings equally.
  const alternatives = Object.entries(WEB_ENCODINGS).sort(
    ([left], [right]) => rate(right) - rate(left),
  );
  for (const [coding, suffix] of alternatives) {
    if (rate(coding) === 0 || rate(coding) < (identity ?? 0)) break;
    const compressed = await web.file(path + suffix);
    if (compressed === undefined) continue;
    headers.set("content-encoding", coding);
    if (file.type) headers.set("content-type", file.type);
    return new Response(compressed, { headers });
  }
  return identity === 0
    ? new Response(null, { status: 406, headers })
    : new Response(file, { headers });
}

/**
 * The host's HTTP side: the page in `webDir`, or the one a compiled host carries. With neither the
 * host serves no page: `/up` still answers (a supervisor asks it) and everything else is the
 * transport's 404.
 */
export function createWebRoutes(
  webDir: string | undefined,
): (request: Request) => Promise<Response | undefined> {
  const carried = embeddedFiles("web");
  const web =
    webDir !== undefined
      ? directory(resolve(webDir))
      : carried === undefined
        ? undefined
        : embedded(carried);

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/up") return new Response("ok");
    if (web === undefined) return undefined;
    const { root } = web;

    if (pathname === "/version") {
      // The id of the bundle on disk, read per request: a rebuild under a running host is
      // what a tab's "an update is waiting" check has to see.
      const id = await (await web.file(join(root, "BUILD")))
        ?.text()
        .catch(() => undefined);
      if (id === undefined || id.trim() === "") return undefined;
      return new Response(id.trim(), {
        headers: { "cache-control": "no-store" },
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") return undefined;
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return new Response("bad request", { status: 400 });
    }
    // The URL parser has already folded `..` away; a decoded `%2e%2e` or a backslash is the
    // rest of the way out of the directory, so the resolved path has to stay inside it.
    const path = resolve(root, `.${decoded.replaceAll("\\", "/")}`);
    if (path !== root && !path.startsWith(root + sep)) return undefined;

    const file = await web.file(path);
    const encoding = request.headers.get("accept-encoding");
    if (file !== undefined) {
      const assets = path.startsWith(join(root, "assets") + sep);
      return await serveFile(
        web,
        path,
        file,
        assets ? IMMUTABLE : "no-cache",
        encoding,
      );
    }
    // A missing file under assets/ is a missing file: answering it with the page would hand
    // the browser HTML where it asked for a script.
    if (decoded.startsWith("/assets/")) return undefined;
    const indexPath = join(root, "index.html");
    const index = await web.file(indexPath);
    if (index === undefined) return undefined;
    return await serveFile(web, indexPath, index, "no-cache", encoding);
  };
}
