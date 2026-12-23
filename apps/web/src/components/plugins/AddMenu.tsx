"use client";

import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Globe,
  Link2,
  MessageSquarePlus,
  PenLine,
  Upload,
  UserRoundPlus,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, Dialog } from "@agentforge/ui/react";
import { useOrgContext } from "@/preview/context";
import { usePlugins, type PluginView } from "@/preview/plugins";
import { useViewportBand } from "@/components/workspace/viewport";
import { useMedia } from "./shared";

/**
 * The Add menu of the plugin directory. Every item is checked against the workspace policy and what
 * actually exists; an item that is not available opens an explanation instead of doing anything.
 * Nothing here grants permission to run uploaded code or to contact an arbitrary server.
 *
 * Pointer and keyboard: a menu button with a submenu (arrows, Home, End, Right or Enter opens the
 * submenu, Left or Escape closes it, Escape on the menu returns focus to the button). Touch screens:
 * a sheet that drills down into the account list and back.
 */

export interface AddItem {
  id: "upload" | "custom" | "account" | "create" | "create-with" | "marketplace";
  label: string;
  icon: ReactNode;
  /** Shown under the label when the item cannot be used here. */
  unavailable: string | null;
  separatorBefore?: boolean;
}

export interface Explanation {
  title: string;
  body: string;
  /** For people who manage plugins: where the setting lives. */
  manage?: string;
}

export function addItems(view: PluginView, canManage: boolean): AddItem[] {
  const { policy } = view.slice;
  const managed = canManage ? " You can change this in Manage plugins." : " Ask an owner or admin.";
  return [
    {
      id: "upload",
      label: "Upload plugin",
      icon: <Upload size={16} />,
      unavailable: policy.allowUpload
        ? "Uploading is not available yet"
        : `Not allowed in this workspace.${managed}`,
    },
    {
      id: "custom",
      label: "Add custom connector",
      icon: <Link2 size={16} />,
      unavailable: policy.allowCustomConnectors
        ? "Custom connectors are not available yet"
        : `Not allowed in this workspace.${managed}`,
    },
    {
      id: "account",
      label: "Add another account",
      icon: <UserRoundPlus size={16} />,
      unavailable: eligibleProviders(view).length ? null : "Connect a plugin first",
    },
    {
      id: "create",
      label: "Create a plugin",
      icon: <PenLine size={16} />,
      unavailable: "Plugin authoring is not available yet",
      separatorBefore: true,
    },
    {
      id: "create-with",
      label: "Create with AgentForge",
      icon: <MessageSquarePlus size={16} />,
      unavailable: null,
    },
    {
      id: "marketplace",
      label: "Add marketplace",
      icon: <Globe size={16} />,
      unavailable: policy.allowMarketplaces
        ? "Marketplaces are not available yet"
        : `Not allowed in this workspace.${managed}`,
      separatorBefore: true,
    },
  ];
}

/** Providers that accept a second account and that this person has already connected. */
export function eligibleProviders(view: PluginView) {
  return view.catalogue.filter(
    (p) => p.multiAccount && p.availability === "available" && view.connectionsFor(p.id).length > 0,
  );
}

export function explain(item: AddItem, canManage: boolean): Explanation {
  const where = canManage ? "Manage plugins → Workspace policy" : undefined;
  switch (item.id) {
    case "upload":
      return {
        title: "Uploading a plugin isn't available",
        body: "An uploaded plugin can contain code. AgentForge does not run uploaded code: when uploads arrive, every plugin will be reviewed before anything in it can run, and only where your workspace allows it.",
        manage: where,
      };
    case "custom":
      return {
        title: "Custom connectors aren't available",
        body: "A custom connector points AgentForge at a server you name. Until connectors are checked and approved for your workspace, AgentForge contacts no server that is not on its approved list.",
        manage: where,
      };
    case "marketplace":
      return {
        title: "Marketplaces aren't available",
        body: "A marketplace is another catalogue of plugins. Only the AgentForge directory is available, and your workspace decides which of its plugins members may use.",
        manage: where,
      };
    case "create":
      return {
        title: "Creating a plugin isn't available yet",
        body: "Writing your own skills and connectors here is planned. Meanwhile, Create with AgentForge drafts a skill as an ordinary task you can review.",
      };
    default:
      return { title: item.label, body: item.unavailable ?? "" };
  }
}

const CREATE_PROMPT =
  "Help me write a reusable skill: the steps an agent should follow when it reviews a database migration.";

function useAddActions() {
  const ctx = useOrgContext();
  const router = useRouter();
  const view = usePlugins();
  const canManage = ctx.can("integrations.manage");
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const run = (item: AddItem) => {
    if (item.id === "create-with") {
      router.push(ctx.href(`tasks/new?prompt=${encodeURIComponent(CREATE_PROMPT)}`));
      return;
    }
    setExplanation(explain(item, canManage));
  };
  const chooseAccount = (pluginId: string) =>
    router.push(ctx.href(`plugins/${pluginId}/connect?another=1`));
  return {
    ctx,
    view,
    canManage,
    items: addItems(view, canManage),
    run,
    chooseAccount,
    explanation,
    setExplanation,
  };
}

function ExplanationDialog({
  explanation,
  onClose,
}: {
  explanation: Explanation | null;
  onClose: () => void;
}) {
  const ctx = useOrgContext();
  const router = useRouter();
  return (
    <Dialog
      open={explanation !== null}
      onClose={onClose}
      titleId="add-explain-title"
      actions={
        <>
          {explanation?.manage ? (
            <Button
              variant="secondary"
              onClick={() => {
                onClose();
                router.push(ctx.href("plugins/manage#policy"));
              }}
            >
              Open workspace policy
            </Button>
          ) : null}
          <Button variant="primary" onClick={onClose}>
            OK
          </Button>
        </>
      }
    >
      <h2 id="add-explain-title" className="af-panel-title">
        {explanation?.title}
      </h2>
      <p className="af-panel-description">{explanation?.body}</p>
    </Dialog>
  );
}

/** Whether to use the touch sheet: a phone layout, or a device whose main pointer is coarse. */
function useTouchSheet(): boolean {
  const band = useViewportBand();
  const coarse = useMedia("(pointer: coarse)");
  return band === "phone" || coarse;
}

export function AddMenu({
  variant = "button",
  directoryShortcut = false,
}: {
  /** `button` is the labelled Add button; `plus` is the round plus of the mobile Plugins home. */
  variant?: "button" | "plus";
  /** The mobile plus also offers the directory. */
  directoryShortcut?: boolean;
}) {
  const touch = useTouchSheet();
  const actions = useAddActions();
  const trigger =
    variant === "plus" ? (
      <span aria-hidden="true" className="plugin-plus-glyph">
        +
      </span>
    ) : (
      <>
        Add <ChevronDown size={14} aria-hidden="true" />
      </>
    );
  return (
    <>
      {touch ? (
        <AddSheet
          trigger={trigger}
          variant={variant}
          directoryShortcut={directoryShortcut}
          actions={actions}
        />
      ) : (
        <AddDropdown
          trigger={trigger}
          variant={variant}
          directoryShortcut={directoryShortcut}
          actions={actions}
        />
      )}
      <ExplanationDialog
        explanation={actions.explanation}
        onClose={() => actions.setExplanation(null)}
      />
    </>
  );
}

type Actions = ReturnType<typeof useAddActions>;

function AddDropdown({
  trigger,
  variant,
  directoryShortcut,
  actions,
}: {
  trigger: ReactNode;
  variant: "button" | "plus";
  directoryShortcut: boolean;
  actions: Actions;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const subMenu = useRef<HTMLDivElement>(null);
  const accountItem = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const subId = useId();
  const providers = eligibleProviders(actions.view);

  // The items of one menu level: a submenu's items belong to the submenu, not to the menu around it.
  const items = (root: HTMLElement | null) =>
    Array.from(root?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []).filter(
      (el) => el.parentElement?.closest("[role=menu]") === root,
    );

  useEffect(() => {
    if (!open) return;
    items(menu.current)[0]?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.parentElement?.contains(t)) {
        setOpen(false);
        setSub(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (sub) items(subMenu.current)[0]?.focus();
  }, [sub]);

  function close(focusButton = true) {
    setOpen(false);
    setSub(false);
    if (focusButton) button.current?.focus();
  }

  function move(e: React.KeyboardEvent, root: HTMLElement | null) {
    const list = items(root);
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else return false;
    return true;
  }

  return (
    <div className="menu-anchor plugin-add">
      <button
        ref={button}
        type="button"
        className={variant === "plus" ? "icon-button plugin-plus" : "af-btn plugin-add-button"}
        data-size="sm"
        aria-label={variant === "plus" ? "Add a plugin" : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label="Add"
          className="menu plugin-add-menu"
          data-align="end"
          onKeyDown={(e) => {
            if (sub) return;
            if (move(e, menu.current)) return;
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            } else if (e.key === "Tab") close(false);
          }}
        >
          {directoryShortcut ? (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="menu-item"
              onClick={() => {
                close();
                router.push(actions.ctx.href("plugins/directory"));
              }}
            >
              <span className="menu-icon" aria-hidden="true">
                <Globe size={16} />
              </span>
              <span className="min-w-0 flex-1">Browse the directory</span>
            </button>
          ) : null}
          {actions.items.map((item) => {
            const separator = item.separatorBefore ? (
              <div role="separator" className="menu-separator" />
            ) : null;
            if (item.id === "account" && !item.unavailable) {
              return (
                <div key={item.id} role="none" className="contents">
                  {separator}
                  <button
                    ref={accountItem}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className="menu-item"
                    aria-haspopup="menu"
                    aria-expanded={sub}
                    aria-controls={sub ? subId : undefined}
                    data-open={sub || undefined}
                    onClick={() => setSub((v) => !v)}
                    onMouseEnter={() => setSub(true)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        setSub(true);
                      }
                    }}
                  >
                    <span className="menu-icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1">{item.label}</span>
                    <ChevronRight size={15} aria-hidden="true" className="subtle" />
                  </button>
                  {sub ? (
                    <div
                      ref={subMenu}
                      id={subId}
                      role="menu"
                      aria-label="Add another account"
                      className="menu plugin-submenu"
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (move(e, subMenu.current)) return;
                        if (e.key === "ArrowLeft" || e.key === "Escape") {
                          e.preventDefault();
                          setSub(false);
                          accountItem.current?.focus();
                        } else if (e.key === "Tab") close(false);
                      }}
                    >
                      {providers.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          className="menu-item"
                          onClick={() => {
                            close();
                            actions.chooseAccount(p.id);
                          }}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            }
            return (
              <div key={item.id} role="none" className="contents">
                {separator}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="menu-item"
                  data-unavailable={item.unavailable ? true : undefined}
                  onMouseEnter={() => setSub(false)}
                  onClick={() => {
                    close();
                    actions.run(item);
                  }}
                >
                  <span className="menu-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{item.label}</span>
                    {item.unavailable ? (
                      <span className="menu-detail block">{item.unavailable}</span>
                    ) : null}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function AddSheet({
  trigger,
  variant,
  directoryShortcut,
  actions,
}: {
  trigger: ReactNode;
  variant: "button" | "plus";
  directoryShortcut: boolean;
  actions: Actions;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<"root" | "accounts">("root");
  const providers = eligibleProviders(actions.view);
  const close = () => {
    setOpen(false);
    setLevel("root");
  };
  return (
    <>
      <button
        type="button"
        className={variant === "plus" ? "icon-button plugin-plus" : "af-btn plugin-add-button"}
        data-size="sm"
        aria-label={variant === "plus" ? "Add a plugin" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {trigger}
      </button>
      <Dialog open={open} onClose={close} titleId="add-sheet-title" className="plugin-sheet">
        <div className="plugin-sheet-head">
          {level === "accounts" ? (
            <button
              type="button"
              className="icon-button"
              aria-label="Back to Add"
              onClick={() => setLevel("root")}
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
          ) : (
            <span className="plugin-sheet-spacer" />
          )}
          <h2 id="add-sheet-title" className="plugin-sheet-title">
            {level === "accounts" ? "Add another account" : "Add"}
          </h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={close}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {level === "root" ? (
          <ul className="plugin-sheet-list">
            {directoryShortcut ? (
              <li>
                <button
                  type="button"
                  className="plugin-sheet-row"
                  onClick={() => {
                    close();
                    router.push(actions.ctx.href("plugins/directory"));
                  }}
                >
                  <Globe size={18} aria-hidden="true" />
                  <span className="flex-1">Browse the directory</span>
                </button>
              </li>
            ) : null}
            {actions.items.map((item) => (
              <li key={item.id} data-separated={item.separatorBefore || undefined}>
                <button
                  type="button"
                  className="plugin-sheet-row"
                  data-unavailable={item.unavailable ? true : undefined}
                  onClick={() => {
                    if (item.id === "account" && !item.unavailable) {
                      setLevel("accounts");
                      return;
                    }
                    close();
                    actions.run(item);
                  }}
                >
                  <span aria-hidden="true">{item.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{item.label}</span>
                    {item.unavailable ? (
                      <span className="plugin-sheet-detail block">{item.unavailable}</span>
                    ) : null}
                  </span>
                  {item.id === "account" && !item.unavailable ? (
                    <ChevronRight size={16} aria-hidden="true" className="subtle" />
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="plugin-sheet-list" aria-label="Providers">
            {providers.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="plugin-sheet-row"
                  onClick={() => {
                    close();
                    actions.chooseAccount(p.id);
                  }}
                >
                  <span className="flex-1">{p.name}</span>
                  <ChevronRight size={16} aria-hidden="true" className="subtle" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
}
