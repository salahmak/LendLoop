"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { useMe } from "@/app/ConvexClientProvider";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CATEGORY_LABELS } from "@/convex/lib/categories";
import { AppShell, useMember } from "./AppShell";
import { AvailabilityStatus, Empty, ErrorAlert, ListSkeleton, TrustedBadge } from "./bits";
import { clashingDays, DateRangePicker, type Selection } from "./DateRangePicker";
import { describeError } from "./errors";
import { formatDate, formatRange, plural, rangeLength } from "./format";
import { Icon } from "./Icon";
import { PhotoEditor, PhotoPicker, useUploadPhotos } from "./PhotoEditor";
import { PhotoGallery } from "./PhotoGallery";
import { ConfirmSheet, Sheet } from "./Sheet";
import { useToast } from "./Toast";
import { ToolForm } from "./ToolForm";
import { useRun } from "./useRun";

type Tool = NonNullable<FunctionReturnType<typeof api.tools.getTool>>;

function useToolId() {
  return useParams<{ toolId: string }>().toolId as Id<"tools">;
}

/** Waits for the member to be synced: the detail page reads it outside <AppShell> for its title. */
function useTool() {
  const toolId = useToolId();
  const ready = useMe().status === "ready";
  return useQuery(api.tools.getTool, ready ? { toolId } : "skip");
}

function ToolGone() {
  return (
    <Empty
      icon="search"
      title="This tool isn't listed anymore"
      actions={
        <Link className="btn btn-secondary" href="/tools">
          Browse tools
        </Link>
      }
    >
      Its owner may have deleted it.
    </Empty>
  );
}

// ---------- new ----------

export function NewToolView() {
  return (
    <AppShell title="List a tool" backHref="/tools">
      <NewTool />
    </AppShell>
  );
}

function NewTool() {
  const create = useMutation(api.tools.createTool);
  const uploadPhotos = useUploadPhotos();
  const setCoverPhoto = useMutation(api.photos.setCoverPhoto);
  const [photos, setPhotos] = useState<{ files: File[]; cover: number }>({ files: [], cover: 0 });
  const router = useRouter();
  const toast = useToast();
  return (
    <>
      <div className="pad" style={{ paddingBottom: 0 }}>
        <h1 className="page-title">List a tool</h1>
      </div>
      <PhotoPicker onChange={setPhotos} />
      <ToolForm
        submitLabel="List it"
        onSubmit={async (fields) => {
          const toolId = await create(fields);
          try {
            const names = await uploadPhotos(toolId, photos.files);
            // Without a choice the first photo is the cover already.
            if (photos.cover > 0) await setCoverPhoto({ toolId, photo: names[photos.cover] });
          } catch (error) {
            // The listing exists now: send the owner to it, so a retry can't list it twice.
            toast(`Listed, but the photos didn't upload. ${describeError(error).message}`);
            router.push(`/tools/${toolId}/edit`);
            return;
          }
          toast("Listed. Neighbors can now ask to borrow it.");
          router.push(`/tools/${toolId}`);
        }}
      />
    </>
  );
}

// ---------- edit ----------

export function EditToolView() {
  return (
    <AppShell title="Edit listing" backHref={`/tools/${useToolId()}`}>
      <EditTool />
    </AppShell>
  );
}

function EditTool() {
  const tool = useTool();
  const update = useMutation(api.tools.updateTool);
  const router = useRouter();
  const toast = useToast();
  if (tool === undefined) return <ListSkeleton rows={2} />;
  if (tool === null) return <ToolGone />;
  if (!tool.isMine) return <Empty icon="alert" title="Only the owner can edit this listing" />;

  return (
    <>
      <div className="pad" style={{ paddingBottom: 0 }}>
        <h1 className="page-title">Edit {tool.name}</h1>
      </div>
      <PhotoEditor tool={tool} />
      <ToolForm
        initial={tool}
        submitLabel="Save changes"
        onSubmit={async (fields) => {
          await update({ toolId: tool._id, ...fields });
          toast("Saved.");
          router.push(`/tools/${tool._id}`);
        }}
      />
    </>
  );
}

// ---------- detail ----------

export function ToolDetailView() {
  const tool = useTool();
  return (
    <AppShell
      title={tool?.name ?? "Tool"}
      backHref="/tools"
      hasDock
      actions={
        tool?.isMine ? (
          <Link className="iconbtn" href={`/tools/${tool._id}/edit`} aria-label="Edit listing">
            <Icon name="edit" />
          </Link>
        ) : null
      }
    >
      <ToolDetail />
    </AppShell>
  );
}

function ToolDetail() {
  const tool = useTool();
  const me = useMember();
  const [requesting, setRequesting] = useState(false);
  if (tool === undefined) return <ListSkeleton rows={2} />;
  if (tool === null) return <ToolGone />;

  return (
    <>
      <PhotoGallery
        name={tool.name}
        category={tool.category}
        photos={tool.photos}
        addHref={tool.isMine ? `/tools/${tool._id}/edit` : null}
      />
      <section className="pad" style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span className="badge">{CATEGORY_LABELS[tool.category]}</span>
          <AvailabilityStatus status={tool.status} />
        </div>
        <h2 className="page-title">{tool.name}</h2>
        <p className="muted" style={{ whiteSpace: "pre-line" }}>
          {tool.description}
        </p>
        <dl className="kv">
          <dt>Condition</dt>
          <dd>{tool.condition}</dd>
          <dt>Listed</dt>
          <dd>{formatDate(tool.listedAt)}</dd>
        </dl>
      </section>

      <div className="owner">
        <span className="avatar lg" aria-hidden="true">
          {tool.ownerFirstName.slice(0, 1)}
        </span>
        <span className="t">
          <b>{tool.isMine ? "You" : tool.ownerFirstName}</b>
          <span className="small muted">
            {tool.isMine ? "This is your listing" : "Lends this tool"}
          </span>
        </span>
        {tool.ownerTrusted && <TrustedBadge label="Trusted lender" />}
      </div>

      <section className="pad" style={{ display: "grid", gap: 10 }}>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Already booked</h3>
        {tool.booked.length === 0 ? (
          <p className="small muted">No bookings yet. Any future day is free.</p>
        ) : (
          <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 8 }}>
            {tool.booked.map((b) => (
              <li key={b.start} style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <Icon name="cal" className="muted" />
                <span className="tnum">{formatRange(b.start, b.end)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {tool.isMine && <OwnerActions tool={tool} />}
      {me.role === "admin" && <AdminActions tool={tool} />}

      <div className="dock">
        {tool.isMine ? (
          <>
            <span className="t">
              <b>Your listing</b>
              Requests show up on your Home page
            </span>
            <Link className="btn btn-secondary" href={`/tools/${tool._id}/edit`}>
              Edit
            </Link>
          </>
        ) : (
          <>
            <span className="t">
              <b>{tool.status === "available" ? "Free to borrow" : "On loan right now"}</b>
              From {tool.ownerFirstName}, pick up nearby
            </span>
            <button className="btn btn-primary" onClick={() => setRequesting(true)}>
              Request to borrow
            </button>
          </>
        )}
      </div>

      {!tool.isMine && (
        <RequestSheet tool={tool} open={requesting} onClose={() => setRequesting(false)} />
      )}
    </>
  );
}

function OwnerActions({ tool }: { tool: Tool }) {
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation(api.tools.deleteTool);
  const router = useRouter();
  const toast = useToast();
  return (
    <section className="pad">
      <button className="btn btn-danger" onClick={() => setConfirming(true)}>
        <Icon name="trash" />
        Delete listing
      </button>
      <ConfirmSheet
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Delete ${tool.name}?`}
        body="It disappears from Browse. Any pending requests are declined and those neighbors are told. Its loan history is kept."
        confirmLabel="Delete listing"
        danger
        onConfirm={async () => {
          await remove({ toolId: tool._id });
          toast("Listing deleted.");
          router.push("/tools");
        }}
      />
    </section>
  );
}

/** Admin-only controls (R8, R16). The server enforces the role; this only hides them. */
function AdminActions({ tool }: { tool: Tool }) {
  const [confirming, setConfirming] = useState(false);
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const removeTool = useMutation(api.tools.adminRemoveTool);
  const router = useRouter();
  const toast = useToast();
  const { run, busy, error } = useRun();

  return (
    <section className="admin-box" aria-label="Admin">
      <b>Admin</b>
      <label className="switch-label" style={{ justifyContent: "space-between" }}>
        {tool.ownerFirstName} is a Trusted Lender
        <span className="switch">
          <input
            type="checkbox"
            checked={tool.ownerTrusted}
            disabled={busy}
            onChange={(e) => {
              const trusted = e.target.checked;
              void run(() => setTrusted({ userId: tool.ownerId, trusted }));
            }}
          />
          <span />
        </span>
      </label>
      {error && <ErrorAlert title="That didn't work" message={error} />}
      <button className="btn btn-danger btn-sm" onClick={() => setConfirming(true)}>
        Remove listing
      </button>
      <ConfirmSheet
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Remove ${tool.name}?`}
        body={`It disappears now. Pending requests are declined and approved loans cancelled; ${tool.ownerFirstName} and those borrowers are told. A loan already picked up carries on until it's returned.`}
        confirmLabel="Remove listing"
        danger
        onConfirm={async () => {
          await removeTool({ toolId: tool._id });
          toast("Listing removed.");
          router.push("/tools");
        }}
      />
    </section>
  );
}

const NOTE_MAX = 280;

/** Dates and a note for the owner, then one primary button (R9, R39). */
function RequestSheet({ tool, open, onClose }: { tool: Tool; open: boolean; onClose: () => void }) {
  const [dates, setDates] = useState<Selection>({});
  const [note, setNote] = useState("");
  const request = useMutation(api.loans.requestLoan);
  const toast = useToast();
  const { run, busy, error } = useRun();
  const clashes = clashingDays(dates, tool.booked);
  const ready = dates.start && dates.end && clashes.length === 0;

  const close = () => {
    setDates({});
    setNote("");
    onClose();
  };

  const send = () =>
    run(
      () =>
        request({
          toolId: tool._id,
          start: dates.start!,
          end: dates.end!,
          note: note.trim() || undefined,
        }),
      () => {
        toast(`Request sent to ${tool.ownerFirstName}.`);
        close();
      },
    );

  return (
    <Sheet open={open} onClose={close} title="Pick your dates">
      <DateRangePicker booked={tool.booked} value={dates} onChange={setDates} />
      {dates.start && dates.end && clashes.length === 0 && (
        <div className="summary tnum">
          <b>{formatRange(dates.start, dates.end)}</b>
          <span className="muted">{plural(rangeLength(dates.start, dates.end), "day")}</span>
        </div>
      )}
      {clashes.length > 0 && (
        <ErrorAlert
          title="Those dates overlap a booking"
          message={`${tool.ownerFirstName}'s ${tool.name} is booked ${clashes
            .map((c) => formatRange(c.start, c.end))
            .join(" and ")}. Choose days around it.`}
        />
      )}
      <div className="field">
        <label htmlFor="note">
          Note for {tool.ownerFirstName}{" "}
          <span className="muted" style={{ fontWeight: 400 }}>
            (optional)
          </span>
        </label>
        <textarea
          id="note"
          className="textarea"
          maxLength={NOTE_MAX}
          placeholder="When you'd like to pick it up, what it's for…"
          aria-describedby="note-help"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="help" id="note-help">
          <span>Visible only to the owner.</span>
          <span className="tnum">
            {note.length} / {NOTE_MAX}
          </span>
        </div>
      </div>
      {error && <ErrorAlert title="The request didn't go through" message={error} />}
      <button className="btn btn-primary btn-block" disabled={!ready || busy} onClick={send}>
        Send request
      </button>
    </Sheet>
  );
}
