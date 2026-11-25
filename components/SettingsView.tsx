"use client";

import { SignOutButton } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import { AppShell, useMember } from "./AppShell";
import { ErrorAlert, ListSkeleton } from "./bits";
import { timeAgo } from "./format";
import { Icon } from "./Icon";
import { useRun } from "./useRun";

type TestDelivery = NonNullable<FunctionReturnType<typeof api.settings.latestTest>>;

const CHANNEL_NAME = { email: "email", discord: "Discord" } as const;

export function SettingsView() {
  return (
    <AppShell title="Settings">
      <div className="settings">
        <Notifications />
        <hr className="hr" />
        <TestIt />
        <hr className="hr" />
        <Account />
      </div>
    </AppShell>
  );
}

function Notifications() {
  const settings = useQuery(api.settings.getSettings);
  const setChannel = useMutation(api.settings.setChannel);
  const clearDiscordUrl = useMutation(api.settings.clearDiscordUrl);
  const { run, busy, error } = useRun();
  // Discord picked but no webhook saved yet: show the form, keep email until it is saved.
  const [addingWebhook, setAddingWebhook] = useState(false);

  if (!settings) {
    return (
      <section className="pad">
        <ListSkeleton rows={2} />
      </section>
    );
  }

  const discordChecked = settings.channel === "discord" || addingWebhook;
  const pick = (channel: "email" | "discord") => {
    if (channel === "discord" && !settings.discordConfigured) return setAddingWebhook(true);
    setAddingWebhook(false);
    if (channel !== settings.channel) void run(() => setChannel({ channel }));
  };

  return (
    <section className="pad settings-sec" aria-busy={busy}>
      <div className="settings-head">
        <h2>Notifications</h2>
        <p className="small muted">Where we send requests, approvals, and reminders.</p>
      </div>
      {error && <ErrorAlert title="We couldn't change this" message={error} />}
      <fieldset className="settings-sec">
        <legend className="sr-only">Notification channel</legend>
        <label className="opt">
          <input
            type="radio"
            name="channel"
            checked={!discordChecked}
            disabled={busy}
            onChange={() => pick("email")}
          />
          <span className="t">
            <b>Email</b>
            <span>{settings.email}</span>
          </span>
        </label>
        <label className="opt">
          <input
            type="radio"
            name="channel"
            checked={discordChecked}
            disabled={busy}
            onChange={() => pick("discord")}
          />
          <span className="t">
            <b>Discord</b>
            <span>Posts to a channel you own, using its webhook</span>
          </span>
        </label>
      </fieldset>
      {addingWebhook ? (
        <WebhookForm
          replacing={settings.discordConfigured}
          onDone={() => setAddingWebhook(false)}
        />
      ) : (
        settings.discordConfigured && (
          <div className="saved">
            <Icon name="check" className="accent" />
            <span className="t">
              <b>Webhook saved</b>
              <span>For your safety, we never show it again.</span>
            </span>
            <span className="actions">
              <button className="btn btn-secondary btn-sm" onClick={() => setAddingWebhook(true)}>
                Replace
              </button>
              <button
                className="btn btn-quiet btn-sm danger"
                disabled={busy}
                onClick={() => void run(() => clearDiscordUrl({}))}
              >
                Remove
              </button>
            </span>
          </div>
        )
      )}
    </section>
  );
}

function WebhookForm({ replacing, onDone }: { replacing: boolean; onDone: () => void }) {
  const saveDiscordUrl = useMutation(api.settings.saveDiscordUrl);
  const { run, busy, error } = useRun();
  const [url, setUrl] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => saveDiscordUrl({ url }), onDone);
  };

  return (
    <form className="settings-sec" onSubmit={submit}>
      <div className={`field${error ? " has-err" : ""}`}>
        <label htmlFor="webhook">{replacing ? "New Discord webhook" : "Discord webhook"}</label>
        <input
          id="webhook"
          className="input"
          type="url"
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="https://discord.com/api/webhooks/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "webhook-error" : "webhook-help"}
        />
        {error ? (
          <span className="err-msg" id="webhook-error">
            <Icon name="alert" />
            {error}
          </span>
        ) : (
          <span className="small muted" id="webhook-help">
            In Discord: Channel settings, then Integrations, then Webhooks. We store it encrypted.
          </span>
        )}
      </div>
      <div className="btn-row">
        <button type="button" className="btn btn-secondary" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || url.trim() === ""}>
          Save webhook
        </button>
      </div>
    </form>
  );
}

function TestIt() {
  const last = useQuery(api.settings.latestTest);
  const send = useMutation(api.settings.sendTestNotification);
  const { run, busy, error } = useRun();

  return (
    <section className="pad settings-sec">
      <div className="settings-head">
        <h2>Test it</h2>
        <p className="small muted">Send yourself a sample message to check it arrives.</p>
      </div>
      <div className="settings-test">
        <button
          className="btn btn-secondary"
          disabled={busy || last === undefined || last?.inFlight}
          onClick={() => void run(() => send({}))}
        >
          Send test
        </button>
        <span aria-live="polite">{last && <TestStatus test={last} />}</span>
      </div>
      {error && <ErrorAlert title="We couldn't send a test" message={error} />}
    </section>
  );
}

function TestStatus({ test }: { test: TestDelivery }) {
  const channel = CHANNEL_NAME[test.channel];
  if (test.status === "sent") {
    return (
      <span className="stat-line ok">
        <Icon name="check" />
        Delivered by {channel} · {timeAgo(test.updatedAt)}
      </span>
    );
  }
  if (test.status === "failed") {
    return (
      <span className="stat-line bad">
        <Icon name="alert" />
        Didn&apos;t arrive: {problem(test)}
      </span>
    );
  }
  return <span className="stat-line muted">Sending by {channel}…</span>;
}

/** A failed delivery's error code in words a member can act on. */
function problem({ errorCode, channel }: TestDelivery): string {
  const name = CHANNEL_NAME[channel];
  switch (errorCode) {
    case "CHANNEL_UNREACHABLE":
      return `we couldn't reach ${name}. Try again in a few minutes.`;
    case "CHANNEL_REJECTED":
      return channel === "discord"
        ? "Discord refused it, which usually means the webhook was deleted. Add a new one."
        : "the mail server refused it.";
    case "INVALID_DESTINATION":
      return "the saved webhook couldn't be used. Add it again.";
    case "TIMEOUT":
      return "the notification service didn't answer in time.";
    default:
      return "something went wrong while sending.";
  }
}

function Account() {
  const me = useMember();
  return (
    <section className="pad settings-sec">
      <h2>Account</h2>
      <p>
        Signed in as <b>{me.firstName}</b>
      </p>
      <SignOutButton>
        <button className="btn btn-secondary btn-block">Sign out</button>
      </SignOutButton>
    </section>
  );
}
