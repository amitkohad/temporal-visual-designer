import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import WorkflowCanvas from "./Canvas";
import ActivityPalette from "./ActivityPalette";
import PaletteDragLayer from "./PaletteDragLayer";
import { autoLayoutDocument } from "./canvas-auto-layout";
import CanvasAlignControls from "./CanvasAlignControls";
import {
  alignNodes,
  distributeNodes,
  snapNodesToGrid,
  toAlignableNodes,
  type AlignCommand,
  type DistributeCommand,
} from "./canvas-align";
import { editorReducer } from "./model";
import type {
  DecisionRoute,
  EditorAction,
  ProjectDocument,
  ProjectEditorState,
} from "./model";
import {
  clientToCanvasWorld,
  evaluatePaletteDrop,
  isPointerOverCanvasViewport,
  placeNodeAt,
  type PaletteDragSession,
  type PaletteDropEvaluation,
} from "./palette-dnd";
import {
  DESIGNER_PALETTE_ENTRIES,
  type DesignerPaletteKind,
} from "./activity-palette";
import {
  createConnectionClient,
  pickOptionsFromFixtures,
  pickOptionsFromSqlFixtures,
  pickOptionsFromSqlExecuteFixtures,
  type ConnectionPickOption,
} from "./connection-api";
import type { CanvasNodeState } from "./Canvas";
import {
  copySelection,
  duplicateSelection,
  pasteClipboard,
  type CanvasClipboard,
} from "./canvas-clipboard";
import type { ExecutionProgress } from "./graph-contract";
import { subscribeRunProgress } from "./release-api";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable
  );
}
import { ChildWorkflowEditor } from "./child-workflow-editor";
import {
  ApprovalAssigneesEditor,
  ApprovalOnRejectEditor,
  DecisionRulesEditor,
  HttpStepEditor,
  ParallelEditor,
  DelayUntilEditor,
  JsonMapStepEditor,
  SqlExecuteStepEditor,
  SqlStepEditor,
  WaitDurationEditor,
  type GraphRun,
} from "./ProjectsGraphEditors";
import { RetryPolicyEditor } from "./RetryPolicyEditor";
import VariablesEditor from "./VariablesEditor";
import { insertSetDataStep } from "./variables-edit";
import { BlobGetStepEditor, BlobPutStepEditor } from "./BlobStepEditor";
import { insertBlobGetStep, insertBlobPutStep } from "./blob-edit";
import { insertSqlExecuteStep } from "./sql-execute-edit";
import {
  insertGraphDecision,
  insertHttpStep,
  insertJsonMapStep,
  insertParallelBlock,
  insertSqlStep,
  parallelScope,
  usesGraphRuntime,
} from "./workflow-edit-graph";
import { issueNodeIds } from "./workflow-edit-wire";
import { createProjectClient, ProjectApiError } from "./project-api";
import type {
  JsonObject,
  ProjectConnection,
  ProjectRevision,
  ProjectSummary,
} from "./project-api";
import {
  listWorkflows,
  projectContentForSave,
  projectDocument,
  withDesignerLayout,
} from "./project-projection";
import {
  createTemplateClient,
  publishBlockedByValidation,
  templateInputFields,
  type TemplateClient,
  type TemplateInfo,
  type ValidationIssue,
} from "./template-api";
import {
  canDeleteStep,
  canInsertAfter,
  canReorderStep,
  deleteDesignerStep,
  insertDecisionStep,
  insertDelayUntilStep,
  renameDecisionBranch,
  reorderDesignerStep,
  sameTopology,
  setDecisionRoute,
} from "./workflow-edit";
import {
  acquireEntraAccessToken,
  fetchBrowserAuthConfig,
  type BrowserAuthConfig,
} from "./entra-auth";
import "./projects.css";

const decisionAsset = new URL("./assets/decision.svg", import.meta.url).href;
const childWorkflowAsset = new URL("./assets/subworkflow.svg", import.meta.url)
  .href;

type Client = ReturnType<typeof createProjectClient>;
type Draft = { label: string; description: string };
type Session = {
  client: Client;
  templates: TemplateClient;
  organizationId: string;
  environmentId: string;
  token: string;
};

export type DesignerPublishGate = {
  connection: ProjectConnection | null;
  projectId: string | null;
  headRevision: number | null;
  workflowId: string | null;
  validationIssues: ValidationIssue[];
  publishBlocked: boolean;
};

export type ProjectsProps = {
  onClose: () => void;
  /** Optional 1C release controls mount point (publish/activate/start). */
  releaseControls?: React.ReactNode;
  onPublishGateChange?: (gate: DesignerPublishGate) => void;
};

export { publishBlockedByValidation };
export type { ValidationIssue };

const failureMessages: Record<string, string> = {
  invalid_request:
    "Check the organization, Dev environment, access token and project size limits, then try again. Your edits are still here.",
  unauthorized:
    "Your access token is missing or expired. Reconnect with a valid token. Your edits are still here.",
  forbidden:
    "You do not have permission for this project. Your edits are still here.",
  not_found:
    "This project could not be found in the selected environment. Your edits are still here.",
  conflict:
    "Save conflict. Your edits are still here. Reload latest to discard local changes.",
  unavailable:
    "The project service is unavailable. Your edits are still here. Try again when it is available.",
  invalid_response:
    "The project service returned an unsupported response. Your edits are still here.",
};

function failure(error: unknown) {
  return (
    failureMessages[
      error instanceof ProjectApiError ? error.code : "unavailable"
    ] ?? failureMessages.unavailable
  );
}

function editorFor(document: ProjectDocument): ProjectEditorState {
  const selectedId = document.nodes[0].id;
  return {
    document,
    past: [],
    future: [],
    selectedId,
    selectedIds: [selectedId],
  };
}

function own<T>(
  record: Record<string, T> | undefined,
  key: string,
): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

type SlotDraft = {
  userId: string;
  rule: "any_one" | "all_approvers";
};

const emptyAssignments = (slots: string[]): Record<string, SlotDraft> =>
  Object.fromEntries(
    slots.map((slot) => [slot, { userId: "", rule: "any_one" as const }]),
  );

export default function Projects({
  onClose,
  releaseControls,
  onPublishGateChange,
}: ProjectsProps) {
  const [organizationId, setOrganizationId] = useState("");
  const [environmentId, setEnvironmentId] = useState("dev");
  const [token, setToken] = useState("");
  const [browserAuth, setBrowserAuth] = useState<BrowserAuthConfig>({
    enabled: false,
  });
  const [session, setSession] = useState<Session | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [templateId, setTemplateId] = useState("employee-onboarding");
  const [draftProjectId, setDraftProjectId] = useState("");
  const [draftName, setDraftName] = useState("");
  const [assignments, setAssignments] = useState<Record<string, SlotDraft>>({});
  const [snapshot, setSnapshot] = useState<ProjectRevision | null>(null);
  const [workflowId, setWorkflowId] = useState("");
  const [editors, setEditors] = useState<Record<string, ProjectEditorState>>(
    {},
  );
  const [baselines, setBaselines] = useState<Record<string, ProjectDocument>>(
    {},
  );
  const [drafts, setDrafts] = useState<Record<string, Record<string, Draft>>>(
    {},
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [confirmation, setConfirmation] = useState<(() => void) | null>(null);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>(
    [],
  );
  const [validatedContent, setValidatedContent] = useState<JsonObject | null>(
    null,
  );
  const [runProgress, setRunProgress] = useState<ExecutionProgress | null>(
    null,
  );
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<CanvasClipboard | null>(null);
  const overlayRef = useRef<HTMLParagraphElement | null>(null);
  const overlayRun = runProgress?.execution_id ?? "";
  const [fixtures, setFixtures] = useState<{
    session: Session | null;
    kind: "http" | "sql" | null;
    options: ConnectionPickOption[];
    failed: boolean;
  }>({ session: null, kind: null, options: [], failed: false });
  const [sqlExecuteFixtures, setSqlExecuteFixtures] = useState<{
    session: Session | null;
    options: ConnectionPickOption[];
    failed: boolean;
  }>({ session: null, options: [], failed: false });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteSearch, setPaletteSearch] = useState("");
  const [paletteDrag, setPaletteDrag] = useState<PaletteDragSession | null>(
    null,
  );
  const [paletteDrop, setPaletteDrop] = useState<{
    evaluation: PaletteDropEvaluation | null;
    overCanvas: boolean;
    world: { x: number; y: number } | null;
  }>({ evaluation: null, overCanvas: false, world: null });
  const suppressPaletteClick = useRef(false);
  const editor = own(editors, workflowId);
  const selected = editor?.document.nodes.find(
    (node) => node.id === editor.selectedId,
  );
  const draft = selected
    ? (own(own(drafts, workflowId), selected.id) ?? selected)
    : null;
  const pending = useMemo(
    () =>
      Object.entries(drafts).some(([workflow, nodes]) =>
        Object.entries(nodes).some(([id, value]) => {
          const node = own(editors, workflow)?.document.nodes.find(
            (item) => item.id === id,
          );
          return (
            node &&
            (node.label !== value.label ||
              node.description !== value.description)
          );
        }),
      ),
    [drafts, editors],
  );
  const appliedChanges = useMemo(
    () =>
      Object.entries(editors).some(
        ([id, state]) =>
          JSON.stringify(state.document) !== JSON.stringify(own(baselines, id)),
      ),
    [editors, baselines],
  );
  const dirty = pending || appliedChanges;
  const executableDirty = useMemo(
    () =>
      Object.entries(editors).some(([id, state]) => {
        const original = own(baselines, id);
        return original ? !sameTopology(original, state.document) : false;
      }),
    [editors, baselines],
  );
  const selectedTemplate =
    templates.find((item) => item.template_id === templateId) ?? null;
  const canInsert = selected
    ? canInsertAfter(editor!.document, selected.id)
    : false;
  const canDelete = selected
    ? canDeleteStep(editor!.document, selected.id)
    : false;
  const canMoveEarlier = selected
    ? canReorderStep(editor!.document, selected.id, "earlier")
    : false;
  const canMoveLater = selected
    ? canReorderStep(editor!.document, selected.id, "later")
    : false;
  const publishBlocked = publishBlockedByValidation(validationIssues);
  useEffect(() => {
    if (overlayRun) overlayRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [overlayRun]);
  const issueNodes = useMemo(
    () => issueNodeIds(validatedContent, workflowId, validationIssues),
    [validatedContent, workflowId, validationIssues],
  );
  const nodeStates = useMemo<
    Record<string, CanvasNodeState> | undefined
  >(() => {
    if (!runProgress || !editor) return undefined;
    const known = new Set(editor.document.nodes.map((node) => node.id));
    const states: Record<string, CanvasNodeState> = {};
    for (const node of runProgress.nodes)
      if (known.has(node.node_id))
        states[node.node_id] = {
          state: node.state,
          routePort: node.route_port,
          skipReason: node.skip_reason,
        };
    return states;
  }, [runProgress, editor]);
  const graphRuntime = editor ? usesGraphRuntime(editor.document) : false;
  const inParallel =
    editor && selected
      ? parallelScope(editor.document).has(selected.id)
      : false;
  const selectedIsHttp = selected?.kind === "http";
  const selectedIsSql = selected?.kind === "sql";
  const selectedIsSqlExecute = selected?.kind === "sql_execute";
  const projectId = snapshot?.project_id ?? null;

  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  useEffect(() => {
    let cancelled = false;
    void fetchBrowserAuthConfig().then((config) => {
      if (!cancelled) setBrowserAuth(config);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);
  useEffect(() => {
    if (!projectId) {
      setRunProgress(null);
      return;
    }
    return subscribeRunProgress(projectId, setRunProgress);
  }, [projectId]);
  useEffect(() => {
    const kind = selectedIsHttp ? "http" : selectedIsSql ? "sql" : null;
    if (
      !session ||
      !kind ||
      (fixtures.session === session && fixtures.kind === kind)
    )
      return;
    let cancelled = false;
    const client = createConnectionClient({
      organizationId: session.organizationId,
      environmentId: session.environmentId,
      token: session.token,
    });
    const load =
      kind === "http"
        ? client
            .listMockFixtures(50)
            .then((page) => pickOptionsFromFixtures(page.items))
        : client
            .listSqlMockFixtures(null, 50)
            .then((items) => pickOptionsFromSqlFixtures(items));
    load
      .then((options) => {
        if (!cancelled) setFixtures({ session, kind, options, failed: false });
      })
      .catch(() => {
        if (!cancelled)
          setFixtures({ session, kind, options: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [session, selectedIsHttp, selectedIsSql, fixtures.session, fixtures.kind]);
  useEffect(() => {
    if (
      !session ||
      !selectedIsSqlExecute ||
      sqlExecuteFixtures.session === session
    )
      return;
    let cancelled = false;
    createConnectionClient({
      organizationId: session.organizationId,
      environmentId: session.environmentId,
      token: session.token,
    })
      .listSqlExecuteMockFixtures(null, 50)
      .then((items) => {
        if (!cancelled)
          setSqlExecuteFixtures({
            session,
            options: pickOptionsFromSqlExecuteFixtures(items),
            failed: false,
          });
      })
      .catch(() => {
        if (!cancelled)
          setSqlExecuteFixtures({ session, options: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [session, selectedIsSqlExecute, sqlExecuteFixtures.session]);
  useEffect(() => {
    if (!onPublishGateChange) return;
    onPublishGateChange({
      connection: session
        ? {
            organizationId: session.organizationId,
            environmentId: session.environmentId,
            token: session.token,
          }
        : null,
      projectId: snapshot?.project_id ?? null,
      headRevision: snapshot?.revision ?? null,
      workflowId: workflowId || null,
      validationIssues,
      publishBlocked,
    });
  }, [
    onPublishGateChange,
    session,
    snapshot,
    workflowId,
    validationIssues,
    publishBlocked,
  ]);

  function begin() {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    return ++generation.current;
  }
  function end(ticket: number) {
    if (ticket !== generation.current) return;
    busyRef.current = false;
    setBusy(false);
  }
  function guard(action: () => void) {
    if (busyRef.current) return;
    if (dirty) setConfirmation(() => action);
    else action();
  }
  function resetProject() {
    setSnapshot(null);
    setWorkflowId("");
    setEditors({});
    setBaselines({});
    setDrafts({});
    setConflict(false);
    setValidationIssues([]);
    setValidatedContent(null);
    setError("");
    setNotice("");
  }
  function disconnect() {
    generation.current += 1;
    setSession(null);
    setProjects([]);
    setTemplates([]);
    setToken("");
    resetProject();
  }
  async function connectWith(
    connection: ProjectConnection,
    ticket: number,
    noticeText: string,
  ) {
    if (connection.environmentId !== "dev") {
      setError("Only the dev environment can be edited in this increment.");
      return;
    }
    const client = createProjectClient(connection);
    const templateClient = createTemplateClient(connection);
    const [result, listed] = await Promise.all([
      client.listProjects(),
      templateClient.listTemplates(),
    ]);
    if (ticket !== generation.current) return;
    setSession({
      client,
      templates: templateClient,
      organizationId: connection.organizationId,
      environmentId: connection.environmentId,
      token: connection.token,
    });
    setOrganizationId(connection.organizationId);
    setEnvironmentId(connection.environmentId);
    setProjects(result);
    setTemplates(listed);
    const first = listed[0];
    if (first) {
      setTemplateId(first.template_id);
      setAssignments(emptyAssignments(first.assignment_slots));
    }
    setToken("");
    setNotice(noticeText);
  }
  async function connect(event: React.FormEvent) {
    event.preventDefault();
    const ticket = begin();
    if (ticket === null) return;
    try {
      await connectWith(
        { organizationId, environmentId, token },
        ticket,
        "Connected to Dev. Create a starter or open a project to edit the supported workflow.",
      );
    } catch (caught) {
      if (ticket === generation.current) setError(failure(caught));
    } finally {
      end(ticket);
    }
  }
  async function signInWithMicrosoft() {
    if (!browserAuth.enabled) return;
    const ticket = begin();
    if (ticket === null) return;
    try {
      const acquired = await acquireEntraAccessToken(browserAuth);
      if (ticket !== generation.current) return;
      await connectWith(
        {
          organizationId: acquired.organizationId,
          environmentId: acquired.environmentId,
          token: acquired.accessToken,
        },
        ticket,
        "Connected with Microsoft Entra. Create a starter or open a project to edit the supported workflow.",
      );
    } catch (caught) {
      if (ticket === generation.current) {
        setError(
          caught instanceof Error && caught.message.startsWith("Entra")
            ? caught.message
            : "Microsoft sign-in did not complete. You can paste a token instead.",
        );
      }
    } finally {
      end(ticket);
    }
  }
  function adopt(
    revision: ProjectRevision,
    selectedWorkflow?: string,
    selectedNode?: string,
  ) {
    const workflows = listWorkflows(revision);
    const id = selectedWorkflow ?? workflows[0]?.id;
    if (!id) throw new Error("Unsupported project");
    const document = projectDocument(revision, id);
    setSnapshot(revision);
    setWorkflowId(id);
    const nextEditor = editorFor(document);
    if (
      selectedNode &&
      document.nodes.some((node) => node.id === selectedNode)
    ) {
      nextEditor.selectedId = selectedNode;
      nextEditor.selectedIds = [selectedNode];
    }
    setEditors({ [id]: nextEditor });
    setBaselines({ [id]: document });
    setDrafts({});
    setConflict(false);
    setValidationIssues([]);
  }
  async function openProject(id: string, retainWorkflow = false) {
    if (!session) return;
    const ticket = begin();
    if (ticket === null) return;
    try {
      const revision = await session.client.readProject(id);
      if (ticket !== generation.current) return;
      try {
        adopt(
          revision,
          retainWorkflow ? workflowId : undefined,
          retainWorkflow ? editor?.selectedId : undefined,
        );
      } catch {
        setError(
          "This workflow is unsupported and cannot be shown safely in the connected editor. Supported views contain up to 50 start, end, approval, decision, HTTP, fork, join, wait, set-data or subworkflow steps and no error routes. Your current edits are still here.",
        );
        return;
      }
      setNotice(`Loaded project revision ${revision.revision}.`);
    } catch (caught) {
      if (ticket === generation.current) setError(failure(caught));
    } finally {
      end(ticket);
    }
  }
  async function createFromTemplate(event: React.FormEvent) {
    event.preventDefault();
    if (!session || !selectedTemplate) return;
    const ticket = begin();
    if (ticket === null) return;
    try {
      const payloadAssignments = Object.fromEntries(
        selectedTemplate.assignment_slots.map((slot) => {
          const draft = assignments[slot] ?? {
            userId: "",
            rule: "any_one" as const,
          };
          return [
            slot,
            {
              rule: draft.rule,
              user_ids: [draft.userId.trim()].filter(Boolean) as string[],
              group_ids: [] as string[],
            },
          ];
        }),
      );
      const created = await session.templates.createProject(templateId, {
        project_id: draftProjectId.trim(),
        name: draftName.trim(),
        assignments: payloadAssignments,
      });
      if (ticket !== generation.current) return;
      setProjects((previous) => {
        if (previous.some((item) => item.project_id === created.project_id))
          return previous.map((item) =>
            item.project_id === created.project_id
              ? { ...item, head_revision: created.revision, name: draftName }
              : item,
          );
        return [
          {
            project_id: created.project_id,
            name: draftName.trim(),
            head_revision: created.revision,
          },
          ...previous,
        ];
      });
      adopt(created);
      setNotice(
        `Created ${selectedTemplate.name} draft at revision ${created.revision}.`,
      );
      setDraftProjectId("");
      setDraftName("");
    } catch (caught) {
      if (ticket === generation.current) setError(failure(caught));
    } finally {
      end(ticket);
    }
  }
  function switchWorkflow(id: string) {
    if (busyRef.current || !snapshot || id === workflowId) return;
    if (pending) {
      setError("Apply pending property edits before switching workflows.");
      return;
    }
    try {
      if (!own(editors, id)) {
        const document = projectDocument(snapshot, id);
        setEditors((previous) => ({ ...previous, [id]: editorFor(document) }));
        setBaselines((previous) => ({ ...previous, [id]: document }));
      }
      setWorkflowId(id);
      setError("");
    } catch {
      setError(
        "This workflow is unsupported and cannot be shown safely in the connected editor. Your current edits are still here.",
      );
    }
  }
  function edit(action: EditorAction) {
    if (busyRef.current || !editor) return;
    if ((action.type === "undo" || action.type === "redo") && pending) {
      setError("Apply pending property edits before using undo or redo.");
      return;
    }
    if (action.type === "undo" || action.type === "redo") {
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[workflowId];
        return next;
      });
    }
    setEditors((previous) => {
      const current = own(previous, workflowId);
      return current
        ? { ...previous, [workflowId]: editorReducer(current, action) }
        : previous;
    });
    if (
      action.type !== "select" &&
      action.type !== "toggleSelect" &&
      action.type !== "selectMany"
    )
      setValidationIssues([]);
  }
  function copySelected() {
    if (!editor || busyRef.current) return;
    const result = copySelection(editor.document, editor.selectedIds);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    setClipboard(result.clipboard);
    setError("");
    setNotice(
      `Copied ${result.clipboard.nodes.length} step${result.clipboard.nodes.length === 1 ? "" : "s"}.`,
    );
  }
  function pasteSelected() {
    if (!editor || busyRef.current) return;
    if (!clipboard) {
      setError("Nothing to paste. Copy steps first.");
      return;
    }
    const result = pasteClipboard(editor.document, clipboard);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    edit({
      type: "replace",
      document: result.document,
      selectedId: result.selectedId,
      selectedIds: result.selectedIds,
    });
    setSelectedEdgeId(null);
    setError("");
    setNotice(
      `Pasted ${result.selectedIds.length} step${result.selectedIds.length === 1 ? "" : "s"}. Save project to persist layout.`,
    );
  }
  function duplicateSelected() {
    if (!editor || busyRef.current) return;
    const result = duplicateSelection(editor.document, editor.selectedIds);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    setClipboard(result.clipboard);
    edit({
      type: "replace",
      document: result.document,
      selectedId: result.selectedId,
      selectedIds: result.selectedIds,
    });
    setSelectedEdgeId(null);
    setError("");
    setNotice(
      `Duplicated ${result.selectedIds.length} step${result.selectedIds.length === 1 ? "" : "s"}. Save project to persist layout.`,
    );
  }
  useEffect(() => {
    if (!editor) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (busyRef.current) return;
      const key = event.key.toLowerCase();
      if (key === "c") {
        event.preventDefault();
        copySelected();
      } else if (key === "v") {
        event.preventDefault();
        pasteSelected();
      } else if (key === "d") {
        event.preventDefault();
        duplicateSelected();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });
  /**
   * Topology/connector/graph/auto-layout helpers commit through the same
   * editorReducer stack. Omitting selectedIds resets multi-select (TVD-39).
   */
  function replaceDocument(next: ProjectDocument, selectedId: string) {
    if (busyRef.current || !editor) return;
    edit({ type: "replace", document: next, selectedId });
    setError("");
  }
  function property(field: keyof Draft, value: string) {
    if (!selected || !draft || busyRef.current) return;
    setDrafts((previous) => ({
      ...previous,
      [workflowId]: {
        ...own(previous, workflowId),
        [selected.id]: {
          label: draft.label,
          description: draft.description,
          [field]: value,
        },
      },
    }));
    setError("");
  }
  function apply(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !draft || busyRef.current) return;
    if (
      !draft.label.trim() ||
      draft.label.trim().length > 80 ||
      draft.description.length > 240
    ) {
      setError(
        "Enter a step name of 1–80 characters and a description of up to 240 characters.",
      );
      return;
    }
    edit({
      type: "edit",
      id: selected.id,
      label: draft.label,
      description: draft.description,
    });
    setDrafts((previous) => {
      const nodes = { ...own(previous, workflowId) };
      delete nodes[selected.id];
      return { ...previous, [workflowId]: nodes };
    });
    setError("");
    setNotice(
      executableDirty
        ? "Step updated locally. Save project to create a revision."
        : "Presentation updated locally. Save project to create a revision.",
    );
  }
  function insertStep(
    kind: "approval" | "timer" | "subworkflow",
    fromPalette = false,
  ) {
    if (!selected || !canInsertAfter(editor!.document, selected.id)) {
      setError(
        "Select a step with exactly one outgoing path to insert after it. Decision and end steps cannot be insertion points.",
      );
      return;
    }
    if (kind === "timer" && graphRuntime) {
      setError(
        "Wait is proof.v1 only (ADR 0073 rejects wait in graph.v1). Remove Decision, parallel, and join before inserting a durable timer.",
      );
      return;
    }
    if (kind === "subworkflow" && graphRuntime) {
      setError(
        "Invoke Child Workflow is proof.v1 only (ADR 0073 rejects child_workflow in graph.v1). Remove Decision, parallel, and join before inserting a child workflow.",
      );
      return;
    }
    edit({ type: "insert", kind, afterId: selected.id });
    if (fromPalette) setPaletteOpen(false);
    setNotice(
      kind === "approval"
        ? "Approval step inserted locally. Save project to update the executable workflow."
        : kind === "subworkflow"
          ? "Invoke Child Workflow inserted from the Activity palette (proof.v1). Bind a same-project workflow and choose await or abandon in step properties."
          : fromPalette
            ? "Wait inserted from the Activity palette with a 60-second proof.v1 timer. Configure the duration in step properties."
            : "Wait step inserted locally with a 60-second proof.v1 timer. Save project to update the executable workflow.",
    );
  }
  function insertVariables(fromPalette = false) {
    if (!selected) return;
    if (graphRuntime) {
      setError(
        "Variables (set_data) is proof-authoring only (ADR 0073 rejects set_data in graph.v1). Remove Decision, parallel, and join before inserting a variable assign.",
      );
      return;
    }
    runGraph(
      (doc) => insertSetDataStep(doc, selected.id),
      fromPalette
        ? "Variables assign inserted from the Activity palette. Declare the schema-typed name and assign from a literal or prior input/step."
        : "Variables assign inserted locally. Save project to update the executable workflow.",
    );
    if (fromPalette) setPaletteOpen(false);
  }
  function insertBlob(kind: "blob_get" | "blob_put", fromPalette = false) {
    if (!selected) return;
    if (graphRuntime) {
      setError(
        "Blob get/put are proof.v1 only (ADR 0073 keeps graph.v1 HTTP-mock-only). Remove Decision, parallel, and join before inserting a blob activity.",
      );
      return;
    }
    runGraph(
      (doc) =>
        kind === "blob_get"
          ? insertBlobGetStep(doc, selected.id)
          : insertBlobPutStep(doc, selected.id),
      fromPalette
        ? `${kind === "blob_get" ? "Blob get" : "Blob put"} inserted from the Activity palette (mock-first Dev). Configure connection pin, object key, size limit and fixture digest.`
        : `${kind === "blob_get" ? "Blob get" : "Blob put"} inserted locally. Save project to update the executable workflow.`,
    );
    if (fromPalette) setPaletteOpen(false);
  }
  function insertFromPalette(kind: DesignerPaletteKind) {
    if (kind === "http") {
      insertGraph("http", true);
      setPaletteOpen(false);
    } else if (kind === "decision") insertGraph("decision", true);
    else if (kind === "sql") {
      if (!selected) return;
      if (graphRuntime) {
        setError(
          "SQL Query is proof.v1 only (ADR 0073 rejects non-HTTP activities in graph.v1). Remove Decision, parallel, and join before inserting a SQL step.",
        );
        return;
      }
      runGraph(
        (doc) => insertSqlStep(doc, selected.id),
        "SQL Query inserted from the Activity palette (proof.v1 mock). Configure connection, fixture digest, and READ statement in step properties. Not graph.v1.",
      );
      setPaletteOpen(false);
    } else if (kind === "sql_execute") {
      if (!selected) return;
      if (graphRuntime) {
        setError(
          "SQL Execute is proof.v1 only (ADR 0073 rejects non-HTTP activities in graph.v1). Remove Decision, parallel, and join before inserting a SQL Execute step.",
        );
        return;
      }
      runGraph(
        (doc) => insertSqlExecuteStep(doc, selected.id),
        "SQL Execute inserted from the Activity palette (proof.v1 mock). Configure connection, execute fixture digest, statement, and optional idempotency key in step properties. Not graph.v1.",
      );
      setPaletteOpen(false);
    } else if (kind === "json_map") {
      if (!selected) return;
      if (graphRuntime) {
        setError(
          "JSON map is proof.v1 only (ADR 0073 keeps graph.v1 HTTP-mock-only). Remove Decision, parallel, and join before inserting a JSON map step.",
        );
        return;
      }
      runGraph(
        (doc) => insertJsonMapStep(doc, selected.id),
        "JSON map inserted from the Activity palette (proof.v1). Configure source JSON, mappings, and expected result digest in step properties. Not graph.v1.",
      );
      setPaletteOpen(false);
    } else if (kind === "delay_until") {
      if (!selected) return;
      if (graphRuntime) {
        setError(
          "Delay until is proof.v1 only (ADR 0073 rejects wait in graph.v1). Remove Decision, parallel, and join before inserting a calendar wait.",
        );
        return;
      }
      runGraph(
        (doc) => insertDelayUntilStep(doc, selected.id),
        "Delay until inserted from the Activity palette (proof.v1 calendar wait). Configure until + IANA timezone in step properties. Duration Wait stays separate.",
      );
      setPaletteOpen(false);
    } else if (kind === "wait") insertStep("timer", true);
    else if (kind === "blob_get" || kind === "blob_put") insertBlob(kind, true);
    else if (kind === "child_workflow") insertStep("subworkflow", true);
    else if (kind === "variables") insertVariables(true);
    else if (kind === "retry") {
      if (!selected || selected.kind !== "http") {
        setError(
          "Select an HTTP activity step to attach a retry policy (attempts, backoff, non-retryable errors).",
        );
        return;
      }
      setPaletteOpen(false);
      setNotice(
        graphRuntime
          ? "Retry policy editor opened. graph.v1 pins HTTP policy to descriptor defaults (ADR 0073); custom attempts require a proof.v1 workflow."
          : "Retry policy editor opened on the selected HTTP activity. Configure attempts, backoff, and non-retryable errors, then save.",
      );
    }
  }
  function clearPaletteDrag() {
    setPaletteDrag(null);
    setPaletteDrop({ evaluation: null, overCanvas: false, world: null });
  }
  function resolvePalettePointer(
    clientX: number,
    clientY: number,
    kind: DesignerPaletteKind,
    document: ProjectDocument,
  ): {
    evaluation: PaletteDropEvaluation | null;
    overCanvas: boolean;
    world: { x: number; y: number } | null;
  } {
    const viewport = window.document.querySelector<HTMLElement>(
      '[data-testid="canvas-viewport"]',
    );
    const overCanvas = isPointerOverCanvasViewport(viewport, clientX, clientY);
    if (!overCanvas || !viewport) {
      return { evaluation: null, overCanvas, world: null };
    }
    const world = clientToCanvasWorld(viewport, clientX, clientY);
    if (!world) return { evaluation: null, overCanvas, world: null };
    return {
      evaluation: evaluatePaletteDrop({
        kind,
        document,
        worldX: world.x,
        worldY: world.y,
        graphRuntime: usesGraphRuntime(document),
      }),
      overCanvas,
      world,
    };
  }
  function commitPaletteDrop(
    current: ProjectEditorState,
    kind: DesignerPaletteKind,
    afterId: string,
    world: { x: number; y: number },
  ) {
    const runtime = usesGraphRuntime(current.document);
    if (kind === "decision") {
      const result = insertGraphDecision(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "Decision inserted from the Activity palette at the drop point with a match branch and a required default branch. Save project to update the executable workflow.",
      );
      return;
    }
    if (kind === "wait") {
      if (runtime) {
        setError(
          "Wait is proof.v1 only (ADR 0073 rejects wait in graph.v1). Remove Decision, parallel, and join before inserting a durable timer.",
        );
        return;
      }
      const next = editorReducer(current, {
        type: "insert",
        kind: "timer",
        afterId,
      });
      if (next === current) {
        setError(
          "Select a step with exactly one outgoing path to insert after it. Decision and end steps cannot be insertion points.",
        );
        return;
      }
      replaceDocument(
        placeNodeAt(next.document, next.selectedId, world.x, world.y),
        next.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "Wait inserted from the Activity palette at the drop point with a 60-second proof.v1 timer. Configure the duration in step properties.",
      );
      return;
    }
    if (kind === "child_workflow") {
      if (runtime) {
        setError(
          "Invoke Child Workflow is proof.v1 only (ADR 0073 rejects child_workflow in graph.v1). Remove Decision, parallel, and join before inserting a child workflow.",
        );
        return;
      }
      const next = editorReducer(current, {
        type: "insert",
        kind: "subworkflow",
        afterId,
      });
      if (next === current) {
        setError(
          "Select a step with exactly one outgoing path to insert after it. Decision and end steps cannot be insertion points.",
        );
        return;
      }
      replaceDocument(
        placeNodeAt(next.document, next.selectedId, world.x, world.y),
        next.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "Invoke Child Workflow inserted from the Activity palette at the drop point (proof.v1). Bind a same-project workflow and choose await or abandon in step properties.",
      );
      return;
    }
    if (kind === "http") {
      const result = insertHttpStep(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "HTTP step inserted from the Activity palette at the drop point (mock fixture path). Configure connection and fixture in step properties; auth/OAuth labels live under Connections.",
      );
      return;
    }
    if (kind === "sql") {
      if (runtime) {
        setError(
          "SQL Query is proof.v1 only (ADR 0073 rejects non-HTTP activities in graph.v1). Remove Decision, parallel, and join before inserting a SQL step.",
        );
        return;
      }
      const result = insertSqlStep(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "SQL Query inserted from the Activity palette at the drop point (proof.v1 mock). Configure connection, fixture digest, and READ statement in step properties.",
      );
      return;
    }
    if (kind === "sql_execute") {
      if (runtime) {
        setError(
          "SQL Execute is proof.v1 only (ADR 0073 rejects non-HTTP activities in graph.v1). Remove Decision, parallel, and join before inserting a SQL Execute step.",
        );
        return;
      }
      const result = insertSqlExecuteStep(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "SQL Execute inserted from the Activity palette at the drop point (proof.v1 mock). Configure connection, execute fixture digest, statement, and optional idempotency key in step properties.",
      );
      return;
    }
    if (kind === "json_map") {
      if (runtime) {
        setError(
          "JSON map is proof.v1 only (ADR 0073 keeps graph.v1 HTTP-mock-only). Remove Decision, parallel, and join before inserting a JSON map step.",
        );
        return;
      }
      const result = insertJsonMapStep(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "JSON map inserted from the Activity palette at the drop point (proof.v1). Configure source JSON, mappings, and expected result digest in step properties.",
      );
      return;
    }
    if (kind === "delay_until") {
      if (runtime) {
        setError(
          "Delay until is proof.v1 only (ADR 0073 rejects wait in graph.v1). Remove Decision, parallel, and join before inserting a calendar wait.",
        );
        return;
      }
      const result = insertDelayUntilStep(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "Delay until inserted from the Activity palette at the drop point (proof.v1). Configure until + IANA timezone in step properties.",
      );
      return;
    }
    if (kind === "variables") {
      if (runtime) {
        setError(
          "Variables (set_data) is proof-authoring only (ADR 0073 rejects set_data in graph.v1). Remove Decision, parallel, and join before inserting a variable assign.",
        );
        return;
      }
      const result = insertSetDataStep(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        "Variables assign inserted from the Activity palette at the drop point. Declare the schema-typed name and assign from a literal or prior input/step.",
      );
      return;
    }
    if (kind === "blob_get" || kind === "blob_put") {
      if (runtime) {
        setError(
          "Blob get/put are proof.v1 only (ADR 0073 keeps graph.v1 HTTP-mock-only). Remove Decision, parallel, and join before inserting a blob activity.",
        );
        return;
      }
      const result =
        kind === "blob_get"
          ? insertBlobGetStep(current.document, afterId)
          : insertBlobPutStep(current.document, afterId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      replaceDocument(
        placeNodeAt(result.document, result.selectedId, world.x, world.y),
        result.selectedId,
      );
      setPaletteOpen(false);
      setNotice(
        `${kind === "blob_get" ? "Blob get" : "Blob put"} inserted from the Activity palette at the drop point (mock-first Dev). Configure connection pin, object key, size limit and fixture digest.`,
      );
    }
  }
  const paletteDragLive = useRef({
    editors,
    workflowId,
    applyDrop: (
      _kind: DesignerPaletteKind,
      _clientX: number,
      _clientY: number,
    ) => {},
  });
  paletteDragLive.current.editors = editors;
  paletteDragLive.current.workflowId = workflowId;
  paletteDragLive.current.applyDrop = (kind, clientX, clientY) => {
    const currentEditor = own(
      paletteDragLive.current.editors,
      paletteDragLive.current.workflowId,
    );
    clearPaletteDrag();
    if (!currentEditor) return;
    const resolved = resolvePalettePointer(
      clientX,
      clientY,
      kind,
      currentEditor.document,
    );
    if (
      !resolved.overCanvas ||
      !resolved.evaluation?.valid ||
      !resolved.world
    ) {
      if (resolved.evaluation?.reason) setError(resolved.evaluation.reason);
      return;
    }
    const targetId = resolved.evaluation.targetId;
    if (!targetId) return;
    if (resolved.evaluation.mode === "configure" && kind === "retry") {
      edit({ type: "select", id: targetId });
      setPaletteOpen(false);
      setNotice(
        usesGraphRuntime(currentEditor.document)
          ? "Retry policy editor opened. graph.v1 pins HTTP policy to descriptor defaults (ADR 0073); custom attempts require a proof.v1 workflow."
          : "Retry policy editor opened on the dropped HTTP activity. Configure attempts, backoff, and non-retryable errors, then save.",
      );
      return;
    }
    if (resolved.evaluation.mode === "insert") {
      commitPaletteDrop(currentEditor, kind, targetId, resolved.world);
    }
  };
  const onPaletteDragMove = useCallback(
    (clientX: number, clientY: number, active: boolean) => {
      setPaletteDrag((previous) => {
        if (!previous) return previous;
        if (active && !previous.active) suppressPaletteClick.current = true;
        const next = { ...previous, clientX, clientY, active };
        if (next.active) {
          const live = paletteDragLive.current;
          const currentEditor = own(live.editors, live.workflowId);
          if (!currentEditor) {
            setPaletteDrop({
              evaluation: null,
              overCanvas: false,
              world: null,
            });
          } else {
            setPaletteDrop(
              resolvePalettePointer(
                clientX,
                clientY,
                next.kind,
                currentEditor.document,
              ),
            );
          }
        }
        return next;
      });
    },
    [],
  );
  const onPaletteDragDrop = useCallback(
    (kind: DesignerPaletteKind, clientX: number, clientY: number) => {
      suppressPaletteClick.current = true;
      paletteDragLive.current.applyDrop(kind, clientX, clientY);
    },
    [],
  );
  const onPaletteDragCancel = useCallback(() => {
    suppressPaletteClick.current = true;
    clearPaletteDrag();
  }, []);
  const onPaletteClickFallback = useCallback(() => {
    clearPaletteDrag();
  }, []);
  function onPalettePointerDown(
    kind: DesignerPaletteKind,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) {
    if (busyRef.current || event.button !== 0) return;
    suppressPaletteClick.current = false;
    setPaletteDrag({
      kind,
      pointerId: event.pointerId,
      originClientX: event.clientX,
      originClientY: event.clientY,
      active: false,
      clientX: event.clientX,
      clientY: event.clientY,
    });
    setPaletteDrop({ evaluation: null, overCanvas: false, world: null });
  }
  const runGraph: GraphRun = (operation, text) => {
    if (!editor || busyRef.current) return;
    const result = operation(editor.document);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    replaceDocument(result.document, result.selectedId);
    setNotice(`${text} Save project to update the executable workflow.`);
  };
  function insertGraph(
    kind: "http" | "decision" | "parallel",
    fromPalette = false,
  ) {
    if (!selected) return;
    if (kind === "http")
      runGraph(
        (doc) => insertHttpStep(doc, selected.id),
        fromPalette
          ? "HTTP step inserted from the Activity palette (mock fixture path). Configure connection and fixture in step properties; auth/OAuth labels live under Connections."
          : "HTTP step inserted (mock fixture path). Configure connection and fixture in step properties; auth/OAuth labels live under Connections.",
      );
    else if (kind === "decision") {
      runGraph(
        (doc) => insertGraphDecision(doc, selected.id),
        fromPalette
          ? "Decision inserted from the Activity palette with a match branch and a required default branch."
          : "Decision inserted with a match branch and a required default branch.",
      );
      if (fromPalette) setPaletteOpen(false);
    } else
      runGraph(
        (doc) => insertParallelBlock(doc, selected.id),
        "Parallel fork and join inserted with two branches.",
      );
  }
  function insertDecision() {
    if (!editor || !selected) return;
    const next = insertDecisionStep(editor.document, selected.id);
    if (!next) {
      setError(
        "Select a step with exactly one outgoing path to insert a decision after it.",
      );
      return;
    }
    const created = next.nodes.find(
      (node) =>
        node.kind === "decision" &&
        !editor.document.nodes.some((item) => item.id === node.id),
    );
    replaceDocument(next, created?.id ?? selected.id);
    setNotice(
      "Approval-route decision inserted locally with approved/rejected branches (legacy authoring subset). Add Decision from the Activity palette for rules that graph.v1 can run. Save to update the executable workflow.",
    );
  }
  function applyBranchLabel(edgeId: string, port: string) {
    if (!editor) return;
    const next = renameDecisionBranch(editor.document, edgeId, port);
    if (!next) {
      setError(
        "Branch labels must be unique identifiers (letters, digits, _ . -) on the decision.",
      );
      return;
    }
    replaceDocument(next, editor.selectedId);
    setNotice(
      "Branch label updated locally. Save project to update the executable workflow.",
    );
  }
  function applyDecisionRoute(sourceNodeId: string) {
    if (!editor || !selected || selected.kind !== "decision") return;
    const route: DecisionRoute | undefined = sourceNodeId
      ? {
          schema_version: "0.1",
          kind: "approval_outcome",
          source_node_id: sourceNodeId,
        }
      : undefined;
    const next = setDecisionRoute(editor.document, selected.id, route);
    if (!next) {
      setError(
        "Pick a prior approval step for the approval-outcome route, or clear the route.",
      );
      return;
    }
    replaceDocument(next, selected.id);
    setNotice(
      route
        ? "Decision route set to approval outcome. This is authoring metadata only — proof.v1 does not evaluate decision routes."
        : "Decision route cleared locally. Save project to update the executable workflow.",
    );
  }
  function removeStep() {
    if (!editor || !selected) return;
    const next = deleteDesignerStep(editor.document, selected.id);
    if (!next) {
      setError(
        "Only approval, wait, and other mid-chain steps with one incoming and one outgoing path can be deleted. Start and end are required.",
      );
      return;
    }
    replaceDocument(next, selected.id);
    setNotice(
      "Step removed locally. Save project to update the executable workflow.",
    );
  }
  function moveStep(direction: "earlier" | "later") {
    if (!editor || !selected) return;
    const next = reorderDesignerStep(editor.document, selected.id, direction);
    if (!next) {
      setError(
        "This step cannot be reordered. Move only mid-chain steps along a single path.",
      );
      return;
    }
    replaceDocument(next, selected.id);
    setNotice(
      "Step order updated locally. Save project to update the executable workflow.",
    );
  }
  async function save() {
    if (!session || !snapshot || pending || !appliedChanges || conflict) return;
    const ticket = begin();
    if (ticket === null) return;
    try {
      let staged = snapshot;
      let executable = false;
      for (const [id, state] of Object.entries(editors)) {
        const original = own(baselines, id);
        if (
          !original ||
          JSON.stringify(state.document) === JSON.stringify(original)
        )
          continue;
        if (sameTopology(original, state.document)) {
          staged = {
            ...staged,
            content: withDesignerLayout(staged, id, state.document),
          };
        } else {
          const result = projectContentForSave(
            staged,
            id,
            state.document,
            original,
          );
          staged = { ...staged, content: result.content };
          executable = executable || result.executable;
        }
      }
      const saved = await session.client.saveProject(
        snapshot.project_id,
        snapshot.revision,
        staged.content,
        executable ? "Update workflow steps" : "Update designer layout",
      );
      if (ticket !== generation.current) return;
      adopt(saved, workflowId, editor?.selectedId);
      setNotice(`Saved project revision ${saved.revision}.`);
      setProjects((previous) =>
        previous.map((project) =>
          project.project_id === saved.project_id
            ? { ...project, head_revision: saved.revision }
            : project,
        ),
      );
    } catch (caught) {
      if (ticket !== generation.current) return;
      if (caught instanceof ProjectApiError && caught.code === "conflict")
        setConflict(true);
      setError(failure(caught));
    } finally {
      end(ticket);
    }
  }
  async function validate() {
    if (!session || !snapshot || pending) return;
    const ticket = begin();
    if (ticket === null) return;
    try {
      let staged = snapshot.content;
      for (const [id, state] of Object.entries(editors)) {
        const original = own(baselines, id);
        if (
          !original ||
          JSON.stringify(state.document) === JSON.stringify(original)
        )
          continue;
        const result = projectContentForSave(
          { ...snapshot, content: staged },
          id,
          state.document,
          original,
        );
        staged = result.content;
      }
      const issues = await session.templates.validateProject(
        snapshot.project_id,
        staged,
      );
      if (ticket !== generation.current) return;
      setValidatedContent(staged);
      setValidationIssues(issues);
      setNotice(
        issues.length
          ? `Validation found ${issues.length} issue${issues.length === 1 ? "" : "s"}. Publish stays blocked until they are resolved.`
          : "Validation passed. Publish can proceed when release controls are available.",
      );
    } catch (caught) {
      if (ticket === generation.current) setError(failure(caught));
    } finally {
      end(ticket);
    }
  }

  return (
    <div className="connected-projects">
      <header className="project-header">
        <div>
          <span className="project-eyebrow">NEXUS FLOW DESIGNER</span>
          <h1>Projects</h1>
        </div>
        <div className="project-header-actions">
          {session && (
            <button disabled={busy} onClick={() => guard(disconnect)}>
              Disconnect
            </button>
          )}
          <button disabled={busy} onClick={() => guard(onClose)}>
            Close projects
          </button>
        </div>
      </header>
      <p className="project-boundary">
        Connected Dev authoring · create descriptor-backed starters, edit
        approval/wait/decision steps, validate, and save executable revisions.
        Publish stays blocked while validation reports issues.
      </p>
      {!session && (
        <form className="connection-form" onSubmit={connect}>
          <h2>Connect to your Dev projects</h2>
          <p>
            Paste a host token (local-demo) or, when Entra is configured on the
            host, sign in with Microsoft. Tokens stay in memory and clear on
            disconnect.
          </p>
          <fieldset disabled={busy}>
            <label htmlFor="project-org">Organization ID</label>
            <input
              id="project-org"
              value={organizationId}
              onChange={(event) => setOrganizationId(event.target.value)}
              autoComplete="off"
              maxLength={128}
            />
            <label htmlFor="project-environment">Environment ID</label>
            <input
              id="project-environment"
              value={environmentId}
              onChange={(event) => setEnvironmentId(event.target.value)}
              autoComplete="off"
              maxLength={128}
            />
            <label htmlFor="project-token">Access token</label>
            <input
              id="project-token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <button className="project-primary" type="submit">
              Connect
            </button>
            {browserAuth.enabled && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void signInWithMicrosoft()}
              >
                Sign in with Microsoft
              </button>
            )}
          </fieldset>
        </form>
      )}
      {(error || conflict) && (
        <p className="project-error" role="alert">
          {conflict ? failureMessages.conflict : error}
        </p>
      )}
      <p className="project-notice" role="status" aria-live="polite">
        {busy ? "Working…" : notice}
      </p>
      {session && (
        <div className="project-content">
          <aside className="project-list" aria-label="Project list">
            <h2>Your projects</h2>
            <p>
              {session.organizationId} / {session.environmentId}
            </p>
            <p>Showing the first 100 projects.</p>
            <form className="template-create" onSubmit={createFromTemplate}>
              <h3>Create from template</h3>
              <fieldset disabled={busy || dirty}>
                <label htmlFor="project-template">Starter</label>
                <select
                  id="project-template"
                  value={templateId}
                  onChange={(event) => {
                    const next = templates.find(
                      (item) => item.template_id === event.target.value,
                    );
                    setTemplateId(event.target.value);
                    if (next)
                      setAssignments(emptyAssignments(next.assignment_slots));
                  }}
                >
                  {templates.map((template) => (
                    <option
                      key={template.template_id}
                      value={template.template_id}
                    >
                      {template.name}
                    </option>
                  ))}
                </select>
                {selectedTemplate && (
                  <div
                    className="template-descriptor"
                    role="region"
                    aria-label="Template details"
                  >
                    <p>{selectedTemplate.description}</p>
                    <dl>
                      <div>
                        <dt>Template ID</dt>
                        <dd>
                          <code>{selectedTemplate.template_id}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>Workflow</dt>
                        <dd>
                          <code>{selectedTemplate.workflow_id}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>Version</dt>
                        <dd>{selectedTemplate.version}</dd>
                      </div>
                      <div>
                        <dt>Approval slots</dt>
                        <dd>{selectedTemplate.assignment_slots.join(", ")}</dd>
                      </div>
                      <div>
                        <dt>Start inputs</dt>
                        <dd>
                          {templateInputFields(selectedTemplate.input_schema)
                            .map(
                              (field) =>
                                `${field.name} (${field.type}${field.required ? ", required" : ""})`,
                            )
                            .join("; ") || "None declared"}
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
                <label htmlFor="template-project-id">Project ID</label>
                <input
                  id="template-project-id"
                  value={draftProjectId}
                  onChange={(event) => setDraftProjectId(event.target.value)}
                  autoComplete="off"
                  maxLength={128}
                  required
                />
                <label htmlFor="template-project-name">Project name</label>
                <input
                  id="template-project-name"
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                  autoComplete="off"
                  maxLength={200}
                  required
                />
                {selectedTemplate?.assignment_slots.map((slot) => {
                  const draft = assignments[slot] ?? {
                    userId: "",
                    rule: "any_one" as const,
                  };
                  return (
                    <div key={slot} className="template-slot">
                      <label htmlFor={`template-slot-${slot}`}>
                        {slot} assignee user ID
                      </label>
                      <input
                        id={`template-slot-${slot}`}
                        value={draft.userId}
                        onChange={(event) =>
                          setAssignments((previous) => ({
                            ...previous,
                            [slot]: {
                              ...draft,
                              userId: event.target.value,
                            },
                          }))
                        }
                        autoComplete="off"
                        maxLength={128}
                        required
                      />
                      <label htmlFor={`template-rule-${slot}`}>
                        {slot} approval rule
                      </label>
                      <select
                        id={`template-rule-${slot}`}
                        value={draft.rule}
                        onChange={(event) =>
                          setAssignments((previous) => ({
                            ...previous,
                            [slot]: {
                              ...draft,
                              rule: event.target.value as
                                | "any_one"
                                | "all_approvers",
                            },
                          }))
                        }
                      >
                        <option value="any_one">Any one approver</option>
                        <option value="all_approvers">All approvers</option>
                      </select>
                    </div>
                  );
                })}
                <button className="project-primary" type="submit">
                  Create draft
                </button>
              </fieldset>
              {dirty && (
                <p>
                  Save or discard project edits before creating another draft.
                </p>
              )}
            </form>
            {!projects.length && (
              <p>No projects are available in this environment.</p>
            )}
            <ul>
              {projects.map((project) => (
                <li key={project.project_id}>
                  <strong>{project.name}</strong>
                  <span>
                    {project.project_id} · revision {project.head_revision}
                  </span>
                  <button
                    aria-label={`Open ${project.project_id}`}
                    disabled={busy}
                    onClick={() =>
                      guard(() => {
                        void openProject(project.project_id);
                      })
                    }
                  >
                    Open project
                  </button>
                </li>
              ))}
            </ul>
          </aside>
          <section
            className="project-editor"
            aria-label="Connected project editor"
          >
            {!snapshot && (
              <div className="project-empty">
                <h2>Choose a project</h2>
                <p>
                  Create a starter from the template catalog descriptor, or open
                  a Dev project to edit supported steps, branch labels and
                  layout.
                </p>
              </div>
            )}
            {snapshot && editor && selected && draft && (
              <>
                <div className="project-editor-toolbar">
                  <div>
                    <h2>
                      {projects.find(
                        (item) => item.project_id === snapshot.project_id,
                      )?.name ?? snapshot.project_id}
                    </h2>
                    <p>
                      <span>Revision {snapshot.revision}</span> ·{" "}
                      <span>
                        {dirty ? "Unsaved changes" : "All changes saved"}
                      </span>
                      {executableDirty ? " · Executable edits pending" : ""}
                      {publishBlocked ? " · Publish blocked" : ""}
                    </p>
                  </div>
                  <div className="project-editor-actions">
                    <button
                      disabled={busy || !editor.past.length || pending}
                      onClick={() => edit({ type: "undo" })}
                    >
                      Undo
                    </button>
                    <button
                      disabled={busy || !editor.future.length || pending}
                      onClick={() => edit({ type: "redo" })}
                    >
                      Redo
                    </button>
                    <button
                      disabled={busy || pending}
                      onClick={() => {
                        void validate();
                      }}
                    >
                      Validate
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        guard(() => {
                          void openProject(snapshot.project_id, true);
                        })
                      }
                    >
                      Reload latest
                    </button>
                    <button
                      className="project-primary"
                      disabled={busy || !appliedChanges || pending || conflict}
                      onClick={() => {
                        void save();
                      }}
                    >
                      Save project
                    </button>
                  </div>
                </div>
                {validationIssues.length > 0 && (
                  <div
                    className="project-validation"
                    role="status"
                    aria-label="Validation issues"
                  >
                    <h3>Validation issues</h3>
                    <ul>
                      {validationIssues.map((issue) => {
                        const [issueNode] = Object.keys(
                          issueNodeIds(validatedContent, workflowId, [issue]),
                        );
                        const target = editor.document.nodes.find(
                          (node) => node.id === issueNode,
                        );
                        return (
                          <li
                            key={`${issue.path}:${issue.code}:${issue.message}`}
                          >
                            <code>{issue.path || "/"}</code> · {issue.code}:{" "}
                            {issue.message}
                            {target && (
                              <button
                                type="button"
                                className="project-issue-jump"
                                onClick={() =>
                                  edit({ type: "select", id: target.id })
                                }
                              >
                                Show {target.label}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <p>
                      Publish is blocked while these authoring issues remain.
                    </p>
                  </div>
                )}
                <div className="project-workflow-select">
                  <label htmlFor="project-workflow">Workflow</label>
                  <select
                    id="project-workflow"
                    disabled={busy || pending}
                    value={workflowId}
                    onChange={(event) => switchWorkflow(event.target.value)}
                  >
                    {listWorkflows(snapshot).map((workflow) => (
                      <option key={workflow.id} value={workflow.id}>
                        {workflow.id}
                      </option>
                    ))}
                  </select>
                  {pending && (
                    <span>
                      Apply pending property edits before saving or switching
                      workflows.
                    </span>
                  )}
                </div>
                {runProgress && (
                  <p
                    ref={overlayRef}
                    className="project-run-overlay"
                    role="status"
                    aria-label="Run progress overlay"
                  >
                    Run {runProgress.execution_id} · {runProgress.run_state} ·
                    release {runProgress.release_id}. The overlay shows the
                    activated release; edits made since may not match it.
                  </p>
                )}
                <div className="connected-workspace">
                  <aside className="activity-rail" aria-label="Activity tools">
                    <button
                      type="button"
                      aria-label="Activities"
                      aria-expanded={paletteOpen}
                      title="Activities"
                      disabled={busy}
                      onClick={() => setPaletteOpen((open) => !open)}
                    >
                      <span aria-hidden="true">⌕</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Browse decisions"
                      title="Decision"
                      disabled={busy}
                      onClick={() => {
                        setPaletteOpen(true);
                        setPaletteSearch("decision");
                      }}
                    >
                      <img src={decisionAsset} alt="" />
                    </button>
                    <button
                      type="button"
                      aria-label="Browse waits"
                      title="Wait"
                      disabled={busy}
                      onClick={() => {
                        setPaletteOpen(true);
                        setPaletteSearch("wait");
                      }}
                    >
                      <span aria-hidden="true">◷</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Browse child workflows"
                      title="Invoke Child Workflow"
                      disabled={busy}
                      onClick={() => {
                        setPaletteOpen(true);
                        setPaletteSearch("child");
                      }}
                    >
                      <img src={childWorkflowAsset} alt="" />
                    </button>
                    <button
                      type="button"
                      aria-label="Browse variables"
                      title="Variables"
                      disabled={busy}
                      onClick={() => {
                        setPaletteOpen(true);
                        setPaletteSearch("variable");
                      }}
                    >
                      <span aria-hidden="true">𝑥</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Browse retry policies"
                      title="Retry policy"
                      disabled={busy}
                      onClick={() => {
                        setPaletteOpen(true);
                        setPaletteSearch("retry");
                      }}
                    >
                      <span aria-hidden="true">↻</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Browse HTTP"
                      title="HTTP"
                      disabled={busy}
                      onClick={() => {
                        setPaletteOpen(true);
                        setPaletteSearch("http");
                      }}
                    >
                      <span aria-hidden="true">⇄</span>
                    </button>
                  </aside>
                  <div className="connected-canvas" inert={busy}>
                    <WorkflowCanvas
                      title={workflowId}
                      contextLabel={
                        executableDirty
                          ? "Executable edits"
                          : "Connected authoring"
                      }
                      document={editor.document}
                      selectedId={editor.selectedId}
                      selectedIds={editor.selectedIds}
                      onSelect={(id) => {
                        setSelectedEdgeId(null);
                        edit({ type: "select", id });
                      }}
                      onToggleSelect={(id) => {
                        setSelectedEdgeId(null);
                        edit({ type: "toggleSelect", id });
                      }}
                      onSelectMany={(ids, primary) => {
                        setSelectedEdgeId(null);
                        edit({ type: "selectMany", ids, primary });
                      }}
                      onMove={(id, dx, dy) =>
                        edit({ type: "move", id, dx, dy })
                      }
                      onMoveMany={(ids, dx, dy) =>
                        edit({ type: "moveMany", ids, dx, dy })
                      }
                      nodeStates={nodeStates}
                      issueNodes={issueNodes}
                      paletteDropActive={Boolean(paletteDrag?.active)}
                      paletteDropTargetId={
                        paletteDrag?.active
                          ? (paletteDrop.evaluation?.targetId ?? null)
                          : null
                      }
                      paletteDropValid={Boolean(
                        paletteDrag?.active &&
                          paletteDrop.overCanvas &&
                          paletteDrop.evaluation?.valid,
                      )}
                      connectors={{
                        selectedEdgeId,
                        onSelectEdge: setSelectedEdgeId,
                        onDocumentEdit: (next, selectedId, message) => {
                          replaceDocument(next, selectedId);
                          if (message) setNotice(message);
                        },
                        onConnectError: (message) => setError(message),
                      }}
                      onAutoLayout={() => {
                        if (busy || !editor) return;
                        const next = autoLayoutDocument(editor.document);
                        if (next === editor.document) {
                          setNotice("Layout is already layered.");
                          return;
                        }
                        replaceDocument(next, editor.selectedId);
                        setNotice(
                          "Auto layout applied. Undo restores previous positions.",
                        );
                      }}
                    />
                    <ActivityPalette
                      open={paletteOpen}
                      search={paletteSearch}
                      onSearchChange={setPaletteSearch}
                      onClose={() => setPaletteOpen(false)}
                      canInsert={canInsert}
                      inParallel={inParallel}
                      graphRuntime={graphRuntime}
                      canConfigureRetry={selected?.kind === "http"}
                      disabled={busy}
                      onAdd={insertFromPalette}
                      onPalettePointerDown={onPalettePointerDown}
                      draggingKind={
                        paletteDrag?.active ? paletteDrag.kind : null
                      }
                      suppressClickRef={suppressPaletteClick}
                    />
                    <PaletteDragLayer
                      session={paletteDrag}
                      evaluation={paletteDrop.evaluation}
                      overCanvas={paletteDrop.overCanvas}
                      labelFor={(kind) =>
                        DESIGNER_PALETTE_ENTRIES.find(
                          (entry) => entry.kind === kind,
                        )?.label ?? kind
                      }
                      onMove={onPaletteDragMove}
                      onDrop={onPaletteDragDrop}
                      onCancel={onPaletteDragCancel}
                      onClickFallback={onPaletteClickFallback}
                    />
                  </div>
                  <aside
                    className="connected-properties"
                    aria-label="Step properties"
                  >
                    <h3>{selected.label}</h3>
                    <p>
                      {selected.kind} · {selected.id}
                    </p>
                    <form onSubmit={apply}>
                      <fieldset disabled={busy}>
                        <label htmlFor="connected-step-name">Step name</label>
                        <input
                          id="connected-step-name"
                          value={draft.label}
                          maxLength={80}
                          onChange={(event) =>
                            property("label", event.target.value)
                          }
                        />
                        <label htmlFor="connected-description">
                          Description
                        </label>
                        <textarea
                          id="connected-description"
                          value={draft.description}
                          maxLength={240}
                          onChange={(event) =>
                            property("description", event.target.value)
                          }
                        />
                        <button type="submit">Apply changes</button>
                      </fieldset>
                    </form>
                    {selected.kind === "http" && selected.http && (
                      <>
                        {fixtures.failed && fixtures.kind === "http" && (
                          <p className="project-notice">
                            Mock fixtures could not be listed; type the
                            connection, revision and fixture digest instead.
                          </p>
                        )}
                        <HttpStepEditor
                          key={`${selected.id}:${JSON.stringify(selected.http)}`}
                          node={selected}
                          options={
                            fixtures.kind === "http" ? fixtures.options : []
                          }
                          disabled={busy}
                          run={runGraph}
                        />
                        <RetryPolicyEditor
                          key={`${selected.id}:retry:${JSON.stringify(selected.policy ?? null)}`}
                          node={selected}
                          disabled={busy}
                          graphRuntime={graphRuntime}
                          run={runGraph}
                        />
                      </>
                    )}
                    {selected.kind === "sql" && selected.sql && (
                      <>
                        {fixtures.failed && fixtures.kind === "sql" && (
                          <p className="project-notice">
                            SQL mock fixtures could not be listed; type the
                            connection, revision and fixture digest instead.
                          </p>
                        )}
                        <SqlStepEditor
                          key={`${selected.id}:${JSON.stringify(selected.sql)}`}
                          node={selected}
                          options={
                            fixtures.kind === "sql" ? fixtures.options : []
                          }
                          disabled={busy}
                          run={runGraph}
                        />
                      </>
                    )}
                    {selected.kind === "sql_execute" && selected.sqlExecute && (
                      <>
                        {sqlExecuteFixtures.failed && (
                          <p className="project-notice">
                            SQL execute mock fixtures could not be listed; type
                            the connection, revision and fixture digest instead.
                          </p>
                        )}
                        <SqlExecuteStepEditor
                          key={`${selected.id}:${JSON.stringify(selected.sqlExecute)}`}
                          node={selected}
                          options={sqlExecuteFixtures.options}
                          disabled={busy}
                          run={runGraph}
                        />
                      </>
                    )}
                    {selected.kind === "json_map" && selected.jsonMap && (
                      <JsonMapStepEditor
                        key={`${selected.id}:${JSON.stringify(selected.jsonMap)}`}
                        node={selected}
                        disabled={busy}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "blob_get" && selected.blobGet && (
                      <BlobGetStepEditor
                        key={`${selected.id}:${JSON.stringify(selected.blobGet)}`}
                        node={selected}
                        disabled={busy}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "blob_put" && selected.blobPut && (
                      <BlobPutStepEditor
                        key={`${selected.id}:${JSON.stringify(selected.blobPut)}`}
                        node={selected}
                        disabled={busy}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "timer" && (
                      <WaitDurationEditor
                        key={`${selected.id}:${selected.wait?.seconds ?? 60}`}
                        node={selected}
                        disabled={busy}
                        graphRuntime={graphRuntime}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "delay_until" && (
                      <DelayUntilEditor
                        key={`${selected.id}:${JSON.stringify(selected.delayUntil ?? null)}`}
                        node={selected}
                        disabled={busy}
                        graphRuntime={graphRuntime}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "subworkflow" && (
                      <ChildWorkflowEditor
                        key={`${selected.id}:${JSON.stringify(selected.childWorkflow ?? null)}`}
                        node={selected}
                        workflowIds={listWorkflows(snapshot!).map(
                          (item) => item.id,
                        )}
                        currentWorkflowId={workflowId}
                        disabled={busy}
                        graphRuntime={graphRuntime}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "update" && (
                      <VariablesEditor
                        key={`${selected.id}:${JSON.stringify(selected.variable ?? null)}`}
                        document={editor.document}
                        node={selected}
                        disabled={busy}
                        graphRuntime={graphRuntime}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "decision" &&
                      selected.decisionConfig && (
                        <DecisionRulesEditor
                          document={editor.document}
                          node={selected}
                          disabled={busy}
                          run={runGraph}
                        />
                      )}
                    {selected.kind === "parallel" && (
                      <ParallelEditor
                        document={editor.document}
                        node={selected}
                        disabled={busy}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "approval" && (
                      <ApprovalAssigneesEditor
                        key={`${selected.id}:${(selected.assigneeUserIds ?? []).join(",")}`}
                        node={selected}
                        disabled={busy}
                        run={runGraph}
                      />
                    )}
                    {selected.kind === "approval" &&
                      (graphRuntime || selected.onReject) && (
                        <ApprovalOnRejectEditor
                          node={selected}
                          disabled={busy}
                          run={runGraph}
                        />
                      )}
                    {selected.kind === "decision" &&
                      !selected.decisionConfig && (
                        <section
                          className="decision-authoring"
                          aria-label="Decision branches"
                        >
                          <h4>Decision branches</h4>
                          <p className="decision-limit">
                            Legacy approval-route subset: rename branch ports
                            and optionally bind the split to one prior approval
                            outcome. graph.v1 runs rule decisions instead; add
                            Decision from the Activity palette.
                          </p>
                          <label htmlFor="decision-route-source">
                            Route on approval outcome from
                          </label>
                          <select
                            id="decision-route-source"
                            disabled={busy}
                            value={selected.decisionRoute?.source_node_id ?? ""}
                            onChange={(event) =>
                              applyDecisionRoute(event.target.value)
                            }
                          >
                            <option value="">No route binding</option>
                            {editor.document.nodes
                              .filter((node) => node.kind === "approval")
                              .map((node) => (
                                <option key={node.id} value={node.id}>
                                  {node.label} ({node.id})
                                </option>
                              ))}
                          </select>
                          <ul className="decision-branches">
                            {editor.document.edges
                              .filter((edge) => edge.source === selected.id)
                              .map((edge) => {
                                const target = editor.document.nodes.find(
                                  (node) => node.id === edge.target,
                                );
                                return (
                                  <li key={edge.id}>
                                    <label htmlFor={`branch-${edge.id}`}>
                                      Branch to {target?.label ?? edge.target}
                                    </label>
                                    <input
                                      id={`branch-${edge.id}`}
                                      defaultValue={edge.label ?? ""}
                                      maxLength={128}
                                      disabled={busy}
                                      onBlur={(event) => {
                                        const next = event.target.value.trim();
                                        if (next === (edge.label ?? "")) return;
                                        applyBranchLabel(edge.id, next);
                                      }}
                                    />
                                  </li>
                                );
                              })}
                          </ul>
                        </section>
                      )}
                    <fieldset disabled={busy} className="connected-steps">
                      <legend>Supported steps</legend>
                      <button
                        type="button"
                        disabled={!canInsert}
                        onClick={() => insertStep("approval")}
                      >
                        Insert approval
                      </button>
                      <button
                        type="button"
                        disabled={!canInsert || graphRuntime}
                        onClick={() => insertStep("timer")}
                      >
                        Insert wait
                      </button>
                      <button
                        type="button"
                        disabled={!canInsert}
                        onClick={insertDecision}
                      >
                        Insert decision
                      </button>
                      <button
                        type="button"
                        disabled={!canInsert}
                        onClick={() => insertGraph("http")}
                      >
                        Insert HTTP step
                      </button>
                      <button
                        type="button"
                        disabled={!canInsert || inParallel}
                        onClick={() => insertGraph("decision")}
                      >
                        Insert Decision
                      </button>
                      <button
                        type="button"
                        disabled={!canInsert || inParallel}
                        onClick={() => insertGraph("parallel")}
                      >
                        Insert parallel block
                      </button>
                      <button
                        type="button"
                        disabled={!canDelete}
                        onClick={removeStep}
                      >
                        Delete step
                      </button>
                      <button
                        type="button"
                        disabled={!canMoveEarlier}
                        onClick={() => moveStep("earlier")}
                      >
                        Move earlier
                      </button>
                      <button
                        type="button"
                        disabled={!canMoveLater}
                        onClick={() => moveStep("later")}
                      >
                        Move later
                      </button>
                    </fieldset>
                    <fieldset disabled={busy} className="connected-move">
                      <legend>
                        Move selected
                        {editor.selectedIds.length > 1
                          ? ` (${editor.selectedIds.length})`
                          : " step"}
                      </legend>
                      {[
                        { label: "left", dx: -20, dy: 0, icon: "←" },
                        { label: "up", dx: 0, dy: -20, icon: "↑" },
                        { label: "down", dx: 0, dy: 20, icon: "↓" },
                        { label: "right", dx: 20, dy: 0, icon: "→" },
                      ].map((direction) => (
                        <button
                          key={direction.label}
                          aria-label={`Move step ${direction.label}`}
                          onClick={() =>
                            editor.selectedIds.length > 1
                              ? edit({
                                  type: "moveMany",
                                  ids: editor.selectedIds,
                                  dx: direction.dx,
                                  dy: direction.dy,
                                })
                              : edit({
                                  type: "move",
                                  id: selected.id,
                                  dx: direction.dx,
                                  dy: direction.dy,
                                })
                          }
                        >
                          {direction.icon}
                        </button>
                      ))}
                    </fieldset>
                    <CanvasAlignControls
                      selectedCount={editor.selectedIds.length}
                      disabled={busy}
                      onAlign={(command: AlignCommand) => {
                        const positions = alignNodes(
                          toAlignableNodes(editor.document.nodes),
                          editor.selectedIds,
                          command,
                        );
                        if (!positions) {
                          setError(
                            "Select two or more steps to align, or the selection is already aligned.",
                          );
                          return;
                        }
                        edit({ type: "placeMany", positions });
                        setNotice(
                          `Aligned ${editor.selectedIds.length} steps (${command}). Save project to keep layout.`,
                        );
                      }}
                      onDistribute={(command: DistributeCommand) => {
                        const positions = distributeNodes(
                          toAlignableNodes(editor.document.nodes),
                          editor.selectedIds,
                          command,
                        );
                        if (!positions) {
                          setError(
                            "Select three or more steps to distribute, or spacing is already even.",
                          );
                          return;
                        }
                        edit({ type: "placeMany", positions });
                        setNotice(
                          `Distributed ${editor.selectedIds.length} steps (${command}). Save project to keep layout.`,
                        );
                      }}
                      onSnapToGrid={() => {
                        const positions = snapNodesToGrid(
                          toAlignableNodes(editor.document.nodes),
                          editor.selectedIds,
                        );
                        if (!positions) {
                          setNotice("Selection is already on the grid.");
                          return;
                        }
                        edit({ type: "placeMany", positions });
                        setNotice(
                          `Snapped ${editor.selectedIds.length} step${editor.selectedIds.length === 1 ? "" : "s"} to the grid. Save project to keep layout.`,
                        );
                      }}
                    />
                    <fieldset disabled={busy} className="connected-move">
                      <legend>Clipboard</legend>
                      <button type="button" onClick={copySelected}>
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={pasteSelected}
                        disabled={!clipboard}
                      >
                        Paste
                      </button>
                      <button type="button" onClick={duplicateSelected}>
                        Duplicate
                      </button>
                    </fieldset>
                    <nav
                      className="connected-outline"
                      aria-label="Workflow outline"
                    >
                      <h3>Workflow outline</h3>
                      <ol>
                        {editor.document.nodes.map((node) => (
                          <li key={node.id}>
                            <button
                              disabled={busy}
                              aria-label={`Inspect ${node.label}`}
                              aria-current={
                                node.id === selected.id ? "step" : undefined
                              }
                              onClick={() =>
                                edit({ type: "select", id: node.id })
                              }
                            >
                              {node.label}
                            </button>
                          </li>
                        ))}
                      </ol>
                    </nav>
                  </aside>
                </div>
                {releaseControls && (
                  <div
                    className="project-release-slot"
                    data-publish-blocked={publishBlocked ? "true" : "false"}
                    aria-label="Release controls"
                  >
                    {releaseControls}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
      {confirmation && (
        <section
          className="discard-confirmation"
          role="alertdialog"
          aria-modal="false"
          aria-label="Discard unsaved changes?"
        >
          <h2>Discard unsaved changes?</h2>
          <p>
            Your applied edits and pending property values will be replaced.
            Keep editing to retain them.
          </p>
          <div>
            <button disabled={busy} onClick={() => setConfirmation(null)}>
              Keep editing
            </button>
            <button
              disabled={busy}
              className="project-discard"
              onClick={() => {
                const action = confirmation;
                setConfirmation(null);
                action();
              }}
            >
              Discard changes
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
