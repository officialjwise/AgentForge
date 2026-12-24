"use client";

import { ArrowLeft, BellRing, CalendarDays, ListChecks, Mail, Paperclip, X } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { Alert, Badge, Button, EmptyState, TextAreaField, TextField } from "@agentforge/ui/react";
import { useOrgContext } from "@/preview/context";
import { actionProblem, usePlugins } from "@/preview/plugins";
import type {
  DeliveryStatus,
  EventAction,
  MailAction,
  ProposedAction,
  ReminderAction,
  SimulatedOutcome,
  TasksAction,
} from "@/preview/plugin-types";

/**
 * Reviewing what an agent proposes to do through a plugin: an email, a calendar event, task changes
 * or a reminder. You see the destination and every detail and can change them; an edit makes a new
 * revision and the approval no longer applies. Sending is one request per approval; a list of items
 * reports a result per item, and only items that confirmably failed can be sent again, after review.
 */

export const STATUS_LABELS: Record<DeliveryStatus, string> = {
  draft: "Draft",
  approved: "Reviewed, ready to send",
  sending: "Sending",
  accepted: "Accepted by the provider",
  failed: "Failed",
  uncertain: "Outcome unknown",
  saved: "Saved as a draft",
  cancelled: "Cancelled",
};
const TONES: Record<DeliveryStatus, "neutral" | "info" | "success" | "danger" | "warning"> = {
  draft: "neutral",
  approved: "info",
  sending: "info",
  accepted: "success",
  failed: "danger",
  uncertain: "warning",
  saved: "neutral",
  cancelled: "neutral",
};

const KIND_ICONS: Record<ProposedAction["kind"], ReactNode> = {
  mail: <Mail size={18} />,
  event: <CalendarDays size={18} />,
  tasks: <ListChecks size={18} />,
  reminder: <BellRing size={18} />,
};

export function actionTitle(a: ProposedAction): string {
  switch (a.kind) {
    case "mail":
      return a.subject || "(No subject)";
    case "event":
      return a.title;
    case "tasks":
      return `${a.items.length} ${a.items.length === 1 ? "item" : "items"} in ${a.destination}`;
    case "reminder":
      return a.text;
  }
}

const KIND_NAMES: Record<ProposedAction["kind"], string> = {
  mail: "Email",
  event: "Calendar event",
  tasks: "Task changes",
  reminder: "Reminder",
};

function OutcomeControl() {
  const view = usePlugins();
  const id = useId();
  return (
    <div className="sim-box">
      <label htmlFor={id} className="sim-box-title">
        Preview: how the provider answers the next send (simulated)
      </label>
      <select
        id={id}
        className="af-select"
        value={view.slice.nextOutcome}
        onChange={(e) => view.store.setNextOutcome(view.orgId, e.target.value as SimulatedOutcome)}
      >
        <option value="accepted">Accepts it</option>
        <option value="failed">Refuses it</option>
        <option value="uncertain">Times out: outcome unknown</option>
      </select>
    </div>
  );
}

export function PluginActions() {
  const ctx = useOrgContext();
  const view = usePlugins();
  const list = view.slice.actions;
  return (
    <div className="plugin-manage stack" key={view.orgId}>
      <div className="plugin-back-row">
        <Link href={ctx.href("plugins")} className="plugin-back">
          <ArrowLeft size={16} aria-hidden="true" /> Plugins
        </Link>
      </div>
      <header>
        <h1 className="plugin-page-title">Actions to review</h1>
        <p className="plugin-section-sub">
          What agents propose to send or change through your plugins. Nothing leaves AgentForge
          until you review it and send it.
        </p>
      </header>
      {list.length ? (
        <ul className="action-list" aria-label="Proposed actions">
          {list.map((a) => {
            const l = view.listing(a.pluginId);
            return (
              <li key={a.id}>
                <Link href={ctx.href(`plugins/actions/${a.id}`)} className="action-row">
                  <span className="action-row-icon" aria-hidden="true">
                    {KIND_ICONS[a.kind]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium truncate">{actionTitle(a)}</span>
                    <span className="block subtle text-xs">
                      {KIND_NAMES[a.kind]} · {l?.name} · from task {a.taskId.toUpperCase()}
                    </span>
                  </span>
                  <Badge tone={TONES[a.status]}>{STATUS_LABELS[a.status]}</Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title="Nothing to review" headingLevel={2}>
          When an agent proposes an email, an event, task changes or a reminder, it waits here for
          you.
        </EmptyState>
      )}
    </div>
  );
}

export function PluginActionReview({ params }: { params: Record<string, string> }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const action = view.slice.actions.find((a) => a.id === params.action);
  if (!action)
    return (
      <EmptyState title="Action not found" headingLevel={1}>
        It may belong to another workspace.{" "}
        <Link href={ctx.href("plugins/actions")}>See actions to review</Link>
      </EmptyState>
    );
  return <Review key={`${view.orgId}:${action.id}`} action={action} />;
}

function Review({ action }: { action: ProposedAction }) {
  const ctx = useOrgContext();
  const view = usePlugins();
  const listing = view.listing(action.pluginId);
  const locked =
    action.status === "sending" ||
    action.status === "accepted" ||
    action.status === "cancelled" ||
    action.status === "uncertain";
  const reviewed = action.approvedRevision === action.revision;
  const problem = actionProblem(action);
  const edit = (patch: Partial<ProposedAction>) =>
    view.store.editAction(view.orgId, action.id, patch);
  const reviewId = useId();
  const sendLabel =
    action.kind === "mail"
      ? "Send"
      : action.kind === "event"
        ? action.change === "create"
          ? "Create event"
          : "Update event"
        : action.kind === "tasks"
          ? action.status === "failed"
            ? `Send ${action.items.filter((i) => i.status === "failed").length} failed again`
            : `Send ${action.items.length} ${action.items.length === 1 ? "change" : "changes"}`
          : "Create reminder";
  const canRetry = action.status === "failed";
  return (
    <div className="action-review stack">
      <div className="plugin-back-row">
        <Link href={ctx.href("plugins/actions")} className="plugin-back">
          <ArrowLeft size={16} aria-hidden="true" /> Actions to review
        </Link>
      </div>
      <header className="action-review-head">
        <span className="action-row-icon" aria-hidden="true">
          {KIND_ICONS[action.kind]}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="plugin-page-title break-anywhere">Review: {actionTitle(action)}</h1>
          <p className="plugin-section-sub">
            {KIND_NAMES[action.kind]} through {listing?.name}, proposed by task{" "}
            <Link href={ctx.href(`tasks/${action.taskId}`)}>{action.taskId.toUpperCase()}</Link> in{" "}
            {ctx.org?.name}.
          </p>
        </div>
        <Badge tone={TONES[action.status]}>{STATUS_LABELS[action.status]}</Badge>
      </header>

      <StatusNotice action={action} />

      <fieldset className="action-form" disabled={locked}>
        <legend className="af-sr-only">Details</legend>
        {action.kind === "mail" ? <MailFields a={action} edit={edit} /> : null}
        {action.kind === "event" ? <EventFields a={action} edit={edit} /> : null}
        {action.kind === "tasks" ? <TaskFields a={action} edit={edit} /> : null}
        {action.kind === "reminder" ? <ReminderFields a={action} edit={edit} /> : null}
      </fieldset>

      {!locked ? (
        <div className="action-approve">
          <label className="action-reviewed" htmlFor={reviewId}>
            <input
              id={reviewId}
              type="checkbox"
              checked={reviewed}
              disabled={Boolean(problem)}
              aria-describedby={problem ? `${reviewId}-problem` : undefined}
              onChange={(e) =>
                e.target.checked
                  ? view.store.approveAction(view.orgId, action.id)
                  : view.store.editAction(view.orgId, action.id, {})
              }
            />
            <span>
              I reviewed revision {action.revision}
              {action.kind === "tasks" && canRetry ? ", including the items that failed" : ""}
              <span className="block subtle text-xs">
                Any change after this needs a new review.
              </span>
            </span>
          </label>
          {problem ? (
            <p id={`${reviewId}-problem`} className="text-sm text-danger">
              {problem}
            </p>
          ) : null}
          <div className="form-actions action-buttons">
            {action.kind === "mail" ? (
              <Button
                variant="secondary"
                onClick={() => view.store.saveActionDraft(view.orgId, action.id)}
              >
                Save draft
              </Button>
            ) : null}
            <Button variant="ghost" onClick={() => view.store.cancelAction(view.orgId, action.id)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!reviewed || Boolean(problem) || action.status === "uncertain"}
              onClick={() => view.store.sendAction(view.orgId, action.id)}
            >
              {sendLabel}
            </Button>
          </div>
          <OutcomeControl />
        </div>
      ) : null}
    </div>
  );
}

function StatusNotice({ action }: { action: ProposedAction }) {
  const view = usePlugins();
  const live = (
    <p className="af-sr-only" role="status" aria-live="polite">
      {STATUS_LABELS[action.status]}
    </p>
  );
  switch (action.status) {
    case "sending":
      return (
        <>
          {live}
          <Alert tone="info" title="Sending">
            Waiting for the provider. Sending again is not possible while it answers.
          </Alert>
        </>
      );
    case "accepted":
      return (
        <>
          {live}
          <Alert tone="success" title="Accepted by the provider (simulated)">
            The provider took it. AgentForge records a redacted receipt in the plugin activity.
          </Alert>
        </>
      );
    case "failed":
      return (
        <>
          {live}
          <Alert tone="danger" title="It failed">
            {action.failure ?? "The provider refused it."} Nothing that failed was delivered. Review
            it again before sending.
          </Alert>
        </>
      );
    case "uncertain":
      return (
        <>
          {live}
          <Alert tone="warning" title="We don't know whether it went through">
            The provider did not answer in time. AgentForge will not send it again by itself, so it
            cannot be delivered twice. Check the provider first.
            <span className="block" style={{ marginTop: "0.5rem" }}>
              <span className="sim-tag">Preview: what checking found (simulated)</span>{" "}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => view.store.resolveUncertain(view.orgId, action.id, true)}
              >
                It went through
              </Button>{" "}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => view.store.resolveUncertain(view.orgId, action.id, false)}
              >
                It did not
              </Button>
            </span>
          </Alert>
        </>
      );
    case "saved":
      return (
        <Alert tone="info" title="Saved as a draft">
          Kept as a draft at the provider (simulated). You can still change and send it.
        </Alert>
      );
    case "cancelled":
      return (
        <Alert tone="info" title="Cancelled">
          Nothing was sent. The task that proposed it can propose it again.
        </Alert>
      );
    default:
      return null;
  }
}

/* Email -------------------------------------------------------------------------------- */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseAddresses(text: string): { list: string[]; invalid: string[] } {
  const list = text
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return { list, invalid: list.filter((x) => !EMAIL.test(x)) };
}

function AddressField({
  label,
  value,
  onChange,
  required,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  required?: boolean;
}) {
  const [text, setText] = useState(value.join(", "));
  const { invalid, list } = parseAddresses(text);
  const error = invalid.length
    ? `Check ${invalid.join(", ")}`
    : required && !list.length
      ? "Add at least one recipient."
      : undefined;
  return (
    <TextField
      id={`mail-${label.toLowerCase()}`}
      label={label}
      value={text}
      error={error}
      autoComplete="off"
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseAddresses(e.target.value).list);
      }}
    />
  );
}

function MailFields({ a, edit }: { a: MailAction; edit: (p: Partial<MailAction>) => void }) {
  const view = usePlugins();
  const accounts = view.connectionsFor("gmail").map((c) => c.account);
  return (
    <div className="stack">
      <div className="af-field">
        <label htmlFor="mail-from" className="af-label">
          From
        </label>
        <select
          id="mail-from"
          className="af-select"
          value={a.account}
          onChange={(e) => edit({ account: e.target.value })}
        >
          {[...new Set([a.account, ...accounts])].map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </div>
      <AddressField label="To" value={a.to} onChange={(to) => edit({ to })} required />
      <AddressField label="Cc" value={a.cc} onChange={(cc) => edit({ cc })} />
      <AddressField label="Bcc" value={a.bcc} onChange={(bcc) => edit({ bcc })} />
      <TextField
        id="mail-subject"
        label="Subject"
        value={a.subject}
        maxLength={200}
        onChange={(e) => edit({ subject: e.target.value })}
      />
      <TextAreaField
        id="mail-body"
        label="Message"
        value={a.body}
        rows={9}
        onChange={(e) => edit({ body: e.target.value })}
      />
      <div>
        <p className="af-label">Attachments</p>
        {a.attachments.length ? (
          <ul className="attachment-list">
            {a.attachments.map((f) => (
              <li key={f.name}>
                <Paperclip size={14} aria-hidden="true" />
                <span className="af-mono">{f.name}</span>
                <span className="subtle text-xs">{f.size}</span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() =>
                    edit({ attachments: a.attachments.filter((x) => x.name !== f.name) })
                  }
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="subtle text-sm">None.</p>
        )}
      </div>
    </div>
  );
}

/* Event -------------------------------------------------------------------------------- */

const ZONES = [
  "Africa/Accra",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "Asia/Kolkata",
  "UTC",
];
const RECURRENCES = ["Does not repeat", "Every weekday", "Weekly", "Monthly on day 1"];

function EventFields({ a, edit }: { a: EventAction; edit: (p: Partial<EventAction>) => void }) {
  const [attendees, setAttendees] = useState(a.attendees.join(", "));
  const parsed = parseAddresses(attendees);
  const endBeforeStart = a.end <= a.start;
  return (
    <div className="stack">
      <p className="text-sm">
        <span className="subtle">Calendar: </span>
        {a.calendar}
      </p>
      <TextField
        id="event-title"
        label="Title"
        value={a.title}
        onChange={(e) => edit({ title: e.target.value })}
      />
      <div className="field-pair">
        <TextField
          id="event-start"
          label="Starts"
          type="datetime-local"
          value={a.start}
          onChange={(e) => edit({ start: e.target.value })}
        />
        <TextField
          id="event-end"
          label="Ends"
          type="datetime-local"
          value={a.end}
          error={endBeforeStart ? "It must end after it starts." : undefined}
          onChange={(e) => edit({ end: e.target.value })}
        />
      </div>
      <div className="field-pair">
        <div className="af-field">
          <label htmlFor="event-zone" className="af-label">
            Time zone
          </label>
          <select
            id="event-zone"
            className="af-select"
            value={a.timeZone}
            onChange={(e) => edit({ timeZone: e.target.value })}
          >
            {ZONES.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </div>
        <div className="af-field">
          <label htmlFor="event-repeat" className="af-label">
            Repeats
          </label>
          <select
            id="event-repeat"
            className="af-select"
            value={a.recurrence}
            onChange={(e) => edit({ recurrence: e.target.value })}
          >
            {RECURRENCES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
      </div>
      <TextField
        id="event-attendees"
        label="Attendees"
        value={attendees}
        error={parsed.invalid.length ? `Check ${parsed.invalid.join(", ")}` : undefined}
        onChange={(e) => {
          setAttendees(e.target.value);
          edit({ attendees: parseAddresses(e.target.value).list });
        }}
      />
      <label className="connection-scope">
        <input
          type="checkbox"
          checked={a.notifyAttendees}
          onChange={(e) => edit({ notifyAttendees: e.target.checked })}
        />
        <span>Email the attendees an invitation</span>
      </label>
      <div>
        <p className="af-label">What changes</p>
        <ul className="dialog-list">
          <li>
            {a.change === "create"
              ? "A new event on your calendar"
              : "An existing event is changed"}
          </li>
          <li>
            {a.attendees.length
              ? `${a.attendees.length} ${a.attendees.length === 1 ? "attendee is" : "attendees are"} ${a.notifyAttendees ? "invited and receive an email" : "added without an email"}`
              : "Nobody else is invited"}
          </li>
          <li>
            {a.recurrence === "Does not repeat"
              ? "Happens once"
              : `Repeats: ${a.recurrence.toLowerCase()}`}
          </li>
          <li>Times are in {a.timeZone}</li>
        </ul>
      </div>
    </div>
  );
}

/* Tasks -------------------------------------------------------------------------------- */

function TaskFields({ a, edit }: { a: TasksAction; edit: (p: Partial<TasksAction>) => void }) {
  return (
    <div className="stack">
      <p className="text-sm">
        <span className="subtle">Destination: </span>
        {a.destination}
      </p>
      <ul className="task-items" aria-label="Items">
        {a.items.map((item, i) => (
          <li key={item.id} className="task-item">
            <div className="task-item-head">
              <Badge tone={item.change === "create" ? "info" : "neutral"}>
                {item.change === "create" ? "New" : "Update"}
              </Badge>
              <Badge tone={TONES[item.status]}>{STATUS_LABELS[item.status]}</Badge>
            </div>
            <TextField
              id={`item-${item.id}`}
              label={`Item ${i + 1}`}
              value={item.title}
              disabled={item.status === "accepted" || item.status === "uncertain"}
              onChange={(e) =>
                edit({
                  items: a.items.map((x) =>
                    x.id === item.id ? { ...x, title: e.target.value } : x,
                  ),
                })
              }
            />
            <p className="subtle text-xs">
              Assignee: {item.assignee ?? "Nobody"} · Due: {item.due ?? "No date"}
            </p>
            {item.failure ? <p className="af-error text-xs">{item.failure}</p> : null}
            {item.status === "uncertain" ? (
              <p className="text-xs">
                Unknown whether it was created. It is not sent again by itself.
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* Reminder ----------------------------------------------------------------------------- */

function ReminderFields({
  a,
  edit,
}: {
  a: ReminderAction;
  edit: (p: Partial<ReminderAction>) => void;
}) {
  return (
    <div className="stack">
      <p className="text-sm">
        <span className="subtle">Calendar: </span>
        {a.destination}
      </p>
      <TextField
        id="reminder-text"
        label="Remind me to"
        value={a.text}
        onChange={(e) => edit({ text: e.target.value })}
      />
      <div className="field-pair">
        <TextField
          id="reminder-at"
          label="First time"
          type="datetime-local"
          value={a.at}
          onChange={(e) => edit({ at: e.target.value })}
        />
        <div className="af-field">
          <label htmlFor="reminder-zone" className="af-label">
            Time zone
          </label>
          <select
            id="reminder-zone"
            className="af-select"
            value={a.timeZone}
            onChange={(e) => edit({ timeZone: e.target.value })}
          >
            {ZONES.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="af-field">
        <label htmlFor="reminder-repeat" className="af-label">
          Repeats
        </label>
        <select
          id="reminder-repeat"
          className="af-select"
          value={a.recurrence}
          onChange={(e) => edit({ recurrence: e.target.value })}
        >
          {RECURRENCES.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </div>
      <p className="text-sm">
        <span className="subtle">Notifies: </span>
        {a.notify}
      </p>
      <p className="subtle text-xs">
        The reminder stops if the calendar connection is disconnected or turned off.
      </p>
    </div>
  );
}
