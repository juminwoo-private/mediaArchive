const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const React = require("react");
const { modules } = require("./helpers.cjs");

function elements(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(child => elements(child, predicate));
  if (!React.isValidElement(tree)) return [];
  return [...(predicate(tree) ? [tree] : []), ...elements(tree.props.children, predicate)];
}

function componentHooks(clientSnapshot = true) {
  const slots = [];
  let index = 0;
  const react = {
    ...React,
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useId: () => `ux-test-${index++}`,
    useSyncExternalStore: () => clientSnapshot,
    useRef(initial) {
      const position = index++;
      return slots[position] ??= { current: initial };
    },
    useState(initial) {
      const position = index++;
      if (!(position in slots)) slots[position] = typeof initial === "function" ? initial() : initial;
      return [slots[position], next => {
        slots[position] = typeof next === "function" ? next(slots[position]) : next;
      }];
    },
  };
  return {
    react,
    render(component, props) {
      index = 0;
      return component(props);
    },
  };
}

test("findQueueStep falls back to global queue when queued item is outside active listQuery", async t => {
  const { findQueueStep } = modules({})("lib/play-order.ts");
  const window = (listQuery, items) => ({
    listQuery,
    items: items.map(id => ({ id, title: id })),
    hasPrevBeyond: false,
    hasNextBeyond: false,
    total: items.length,
  });
  const lists = {
    "?person=artistA": window("?person=artistA", ["a1", "a2"]),
    "": window("", ["a1", "q1", "b1", "b2"]),
  };
  const calls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const params = new URL(url, "http://local").searchParams;
    const lq = params.get("listQuery");
    calls.push(lq);
    const queue = lists[lq];
    return { ok: Boolean(queue), json: async () => queue };
  };
  t.after(() => { globalThis.fetch = prevFetch; });

  assert.equal(await findQueueStep("?person=artistA", "q1", "next", item => item.id), "b1");
  assert.deepEqual(calls, ["?person=artistA", ""]);
  calls.length = 0;
  assert.equal(await findQueueStep("?person=artistA", "q1", "prev", item => item.id), "a1");
  assert.deepEqual(calls, ["?person=artistA", ""]);
});

test("applyTheme and themeBootScript sync --accent and meta[name=theme-color] without breaking minimal stubs", () => {
  const { THEMES, applyTheme, themeBootScript } = modules({})("lib/ui-theme.ts");
  const expectedMeta = {
    cream: "#f7f3ec",
    cinema: "#0d0e12",
    y2k: "#eceff4",
    press: "#fff4d6",
    blueprint: "#081a34",
    jazz: "#0b201c",
    pixel: "#ffabbf",
    arcade: "#0f1326",
    inlay: "#0b111b",
    sea: "#cbf0ff",
    christmas: "#f9f5e9",
    seollal: "#faf4e6",
    pokemon: "#ffda45",
    quest: "#15152e",
    dragonball: "#beebff",
    chiikawa: "#fff3ed",
  };
  const prevDocument = globalThis.document;
  try {
    for (const { value } of THEMES) {
      const vars = {};
      let themeColor = "";
      const doc = {
        documentElement: { dataset: {}, style: { setProperty: (k, v) => { vars[k] = v; } } },
        querySelector: sel => sel === 'meta[name="theme-color"]'
          ? { setAttribute: (attr, val) => { if (attr === "content") themeColor = val; } }
          : null,
      };
      globalThis.document = doc;
      applyTheme({ themeMode: value, accentHex: "#7c5cff", customBrandTitle: "" });
      assert.equal(vars["--accent"], vars["--primary-text"]);
      assert.equal(themeColor, expectedMeta[value]);

      const bootVars = {};
      let bootThemeColor = "";
      vm.runInNewContext(themeBootScript(), {
        document: {
          documentElement: { dataset: {}, style: { setProperty: (k, v) => { bootVars[k] = v; } } },
          querySelector: () => ({ setAttribute: (_a, val) => { bootThemeColor = val; } }),
        },
        localStorage: { getItem: () => JSON.stringify({ themeMode: value, accentHex: "#7c5cff" }) },
      });
      assert.equal(bootVars["--accent"], bootVars["--primary-text"]);
      assert.equal(bootThemeColor, expectedMeta[value]);
    }
  } finally {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("GET /api/settings queries allowlist only with no-store header and rejects invalid POST JSON", async () => {
  let capturedWhere = null;
  const load = modules({
    "@/lib/prisma": {
      prisma: {
        settings: {
          findMany: async args => {
            capturedWhere = args?.where;
            return [
              { key: "DOWNLOAD_PATH", value: "D:\\Media" },
              { key: "REGISTRATION_OPEN", value: "false" },
              { key: "JWT_SECRET", value: "must-not-leak" },
            ];
          },
        },
      },
    },
    "@/lib/api-auth": {
      getSessionUser: async () => ({ id: "admin", role: "ADMIN" }),
      forbidden: () => Response.json({ error: "forbidden" }, { status: 403 }),
    },
  });
  const api = load("app/api/settings/route.ts");
  const res = await api.GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(capturedWhere, { key: { in: ["DOWNLOAD_PATH", "REGISTRATION_OPEN", "SHARED_STORAGE"] } });
  assert.deepEqual(await res.json(), { DOWNLOAD_PATH: "D:\\Media", REGISTRATION_OPEN: "false" });

  const badPost = await api.POST(new Request("http://local/api/settings", { method: "POST", body: "{not-json" }));
  assert.equal(badPost.status, 400);
});

test("Nav exposes /versus and /settings to signed-out desktop users and hides mobile tabbar on /v/[id]", t => {
  const hooks = componentHooks(true);
  let currentPath = "/";
  let currentSearch = "";
  const prevDocument = globalThis.document;
  const fakeBody = {};
  globalThis.document = { body: fakeBody };
  t.after(() => {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  });

  const Nav = modules({
    react: hooks.react,
    "react-dom": { createPortal: (content, container) => React.createElement("div", { "data-portal-target": container === fakeBody ? "body" : "other" }, content) },
    "@/app/providers": { useSession: () => null },
    "next/navigation": { usePathname: () => currentPath, useSearchParams: () => new URLSearchParams(currentSearch), useRouter: () => ({ refresh() {} }) },
    "next/link": ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
    "@/components/Toast": { useToast: () => () => {} },
    "@/lib/use-downloads": { useDownloads: () => ({ active: 0 }), onDownloadDone: () => () => {} },
    "@/components/MobileShortcuts": { useMobileShortcuts: () => ({ tabs: [], update() {} }), __esModule: true, default: () => null },
    "@/components/Icon": () => null,
    "@/components/SecretModeToggle": () => null,
    "@/components/ThemeQuickSwitch": () => null,
    "@/lib/use-new-since": { startVisit() {} },
    "@/components/WorkCenter": () => null,
    "@/components/CommandPalette": () => null,
  })("components/Nav.tsx").default;

  const renderNav = () => {
    const boundNav = hooks.render(Nav).props.children.type();
    return hooks.render(boundNav.type, boundNav.props);
  };
  const homeTree = renderNav();
  const desktopHrefs = elements(homeTree, el => el.type === "nav" && el.props.className === "nav-desktop")
    .flatMap(nav => elements(nav, el => typeof el.props.href === "string").map(a => a.props.href));
  assert.ok(desktopHrefs.includes("/versus"), "signed-out desktop nav should include /versus");
  assert.ok(desktopHrefs.includes("/settings"), "signed-out desktop nav should include /settings");
  assert.equal(elements(homeTree, el => el.type === "nav" && el.props.className === "mobile-tabbar").length, 1);

  currentPath = "/play/video";
  currentSearch = "from=library";
  const libraryTree = renderNav();
  assert.ok(elements(libraryTree, el => el.props.href === "/library" && el.props["aria-current"] === "page").length > 0);

  currentPath = "/v/shared-video";
  const sharedTree = renderNav();
  assert.equal(elements(sharedTree, el => el.type === "nav" && el.props.className === "mobile-tabbar").length, 0);
});
