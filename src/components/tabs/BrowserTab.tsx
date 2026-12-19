import { ActionIcon, Box, Group, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import {
  IconArrowLeft,
  IconArrowRight,
  IconExternalLink,
  IconHome,
  IconRefresh,
} from "@tabler/icons-react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { commands } from "@/bindings";
import { activeTabAtom, tabsAtom } from "@/state/atoms";
import { createTab } from "@/utils/tabs";

export const BROWSER_HOME = "https://www.chess.com/";

// The page a browser tab was last on, so it reopens there after a restart.
const lastUrlKey = (id: string) => `browser-url-${id}`;

// Selectors for app pop-ups (menus, dialogs, dropdowns). The browser is a
// separate native view drawn on top of the app, so it would cover them: it is
// hidden while any is open.
const OVERLAY_SELECTOR = '[role="dialog"], [role="menu"], [role="listbox"], [role="alertdialog"]';

function useOverlayOpen(): boolean {
  const [open, setOpen] = useState(() => document.querySelector(OVERLAY_SELECTOR) !== null);
  useEffect(() => {
    const check = () => setOpen(document.querySelector(OVERLAY_SELECTOR) !== null);
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    check();
    return () => observer.disconnect();
  }, []);
  return open;
}

// Runs browser commands one after another, so a hide never overtakes the show
// that came before it.
function useCommandQueue() {
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  return useCallback((task: () => Promise<unknown>) => {
    chain.current = chain.current
      .then(task)
      .then((result) => {
        // Commands report failures as { status: "error" } rather than throwing.
        if (result && typeof result === "object" && "status" in result && result.status === "error") {
          console.error("Browser tab:", "error" in result ? result.error : result);
        }
      })
      .catch((error) => console.error(error));
  }, []);
}

// The name of a tab opened from a page: "Chess.com" for Chess.com pages,
// otherwise the site's host.
function tabName(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host === "chess.com" || host.endsWith(".chess.com") ? "Chess.com" : host;
  } catch {
    return "Chess.com";
  }
}

function toUrl(input: string): string {
  const trimmed = input.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

// A tab with a web browser in it (Chess.com by default). It is a plain browser:
// the pages it shows get no access to the app.
export default function BrowserTab({ id }: { id: string }) {
  const { t } = useTranslation();
  const areaRef = useRef<HTMLDivElement>(null);
  const overlayOpen = useOverlayOpen();
  const enqueue = useCommandQueue();
  const [address, setAddress] = useState(
    () => sessionStorage.getItem(lastUrlKey(id)) ?? BROWSER_HOME,
  );
  const [startUrl] = useState(address);
  const setTabs = useSetAtom(tabsAtom);
  const setActiveTab = useSetAtom(activeTabAtom);

  // A page asked for a new browser tab (a link with target="_blank", or
  // Chess.com's puzzle "explore" button): open it in a new tab of the app.
  useEffect(() => {
    const unlisten = listen<{ id: string; url: string }>("browser-new-window", (event) => {
      if (event.payload.id !== id) return;
      void createTab({
        tab: { name: tabName(event.payload.url), type: "browser" },
        setTabs,
        setActiveTab,
        browserUrl: event.payload.url,
      });
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [id, setTabs, setActiveTab]);

  // Keep the address bar in step with the page.
  useEffect(() => {
    const unlisten = listen<{ id: string; url: string }>("browser-page", (event) => {
      if (event.payload.id !== id) return;
      setAddress(event.payload.url);
      sessionStorage.setItem(lastUrlKey(id), event.payload.url);
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [id]);

  // Place the browser over the content area, follow it as the window or
  // layout changes, and hide it when the tab is left or a pop-up is open.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    if (overlayOpen) {
      enqueue(() => commands.browserHide(id));
      return;
    }

    let shown = false;
    const place = () => {
      const { x, y, width, height } = area.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      if (shown) {
        enqueue(() => commands.browserSetBounds(id, x, y, width, height));
      } else {
        shown = true;
        enqueue(() => commands.browserShow(id, startUrl, x, y, width, height));
      }
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(area);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      enqueue(() => commands.browserHide(id));
    };
  }, [id, overlayOpen, startUrl, enqueue]);

  const navigate = (action: "back" | "forward" | "reload" | "go", url?: string) =>
    enqueue(() => commands.browserNavigate(id, action, url ?? null));

  return (
    <Stack h="100%" gap={6} pt={6}>
      <Group gap={4} wrap="nowrap">
        <Tooltip label={t("Browser.Back")}>
          <ActionIcon variant="subtle" onClick={() => navigate("back")} aria-label={t("Browser.Back")}>
            <IconArrowLeft size="1.1rem" />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t("Browser.Forward")}>
          <ActionIcon
            variant="subtle"
            onClick={() => navigate("forward")}
            aria-label={t("Browser.Forward")}
          >
            <IconArrowRight size="1.1rem" />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t("Browser.Reload")}>
          <ActionIcon
            variant="subtle"
            onClick={() => navigate("reload")}
            aria-label={t("Browser.Reload")}
          >
            <IconRefresh size="1.1rem" />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t("Browser.Home")}>
          <ActionIcon
            variant="subtle"
            onClick={() => navigate("go", BROWSER_HOME)}
            aria-label={t("Browser.Home")}
          >
            <IconHome size="1.1rem" />
          </ActionIcon>
        </Tooltip>
        <TextInput
          size="xs"
          flex={1}
          value={address}
          onChange={(event) => setAddress(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && address.trim()) {
              navigate("go", toUrl(address));
            }
          }}
          onFocus={(event) => event.currentTarget.select()}
          aria-label={t("Browser.Address")}
          spellCheck={false}
        />
        <Tooltip label={t("Browser.OpenExternal")}>
          <ActionIcon
            variant="subtle"
            onClick={() => void openUrl(toUrl(address))}
            aria-label={t("Browser.OpenExternal")}
          >
            <IconExternalLink size="1.1rem" />
          </ActionIcon>
        </Tooltip>
      </Group>
      <Box
        ref={areaRef}
        flex={1}
        style={{
          minHeight: 0,
          borderRadius: "var(--mantine-radius-sm)",
          border: "1px solid var(--mantine-color-default-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {/* Seen only while the browser is hidden behind an open pop-up. */}
        <Text c="dimmed" size="sm">
          {overlayOpen ? t("Browser.Hidden") : t("Browser.Loading")}
        </Text>
      </Box>
    </Stack>
  );
}
