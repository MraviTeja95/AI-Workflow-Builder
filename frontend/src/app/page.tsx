"use client";

import {
  ReactFlow,
  Background,
  Controls,
  ControlButton,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";

import "@xyflow/react/dist/style.css";

import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { WorkflowNode } from "@/components/WorkflowNode";
import { NodePropertiesPanel } from "@/components/NodePropertiesPanel";
import { ExecutionTimeline } from "@/components/ExecutionTimeline";
import { LoginScreen } from "@/components/LoginScreen";
import { WorkflowGuide } from "@/components/WorkflowGuide";
import { BrandLogo } from "@/components/BrandLogo";
import { useAuth } from "@/context/AuthContext";
import { useMounted } from "@/hooks/useMounted";
import { planDemoRun, demoStepOutput } from "@/lib/demoSimulation";
import { useWorkflowStepRunsSubscription } from "@/hooks/useWorkflowStepRunsSubscription";
import {
  type WorkflowNodeData,
  type WorkflowNodeConfig,
  type NodeType,
  type StepRunStatus,
  DEFAULT_NODE_CONFIGS,
} from "@/types/workflow";

const initialNodes: Node<WorkflowNodeData>[] = [
  {
    id: "trigger-1",
    type: "workflowNode",
    position: { x: 80, y: 180 },
    data: {
      label: "Trigger",
      icon: "⚡",
      nodeType: "trigger",
      config: JSON.parse(JSON.stringify(DEFAULT_NODE_CONFIGS.trigger.config)),
    },
  },
  {
    id: "ai-agent-2",
    type: "workflowNode",
    position: { x: 360, y: 180 },
    data: {
      label: "AI Agent",
      icon: "🤖",
      nodeType: "ai_agent",
      config: {
        aiAgent: {
          model: "Gemini",
          systemPrompt:
            "You are an intelligent workflow automation agent. Analyze incoming data and generate a clear evaluation decision.",
          userPrompt:
            "Analyze customer order ORD-9876 with amount $1,499. Respond with 'ORDER STATUS: APPROVED' followed by a short summary of the processing decision.",
          temperature: 0.7,
          maxTokens: 2048,
        },
      },
    },
  },
  {
    id: "condition-3",
    type: "workflowNode",
    position: { x: 640, y: 180 },
    data: {
      label: "Condition",
      icon: "◆",
      nodeType: "condition",
      config: {
        condition: {
          field: "content",
          operator: "contains",
          value: "APPROVED",
          expression: 'lastOutput.content && lastOutput.content.includes("APPROVED")',
        },
      },
    },
  },
  {
    id: "notify-4",
    type: "workflowNode",
    position: { x: 920, y: 180 },
    data: {
      label: "Notify",
      icon: "📢",
      nodeType: "notify",
      config: {
        notify: {
          channel: "Email",
          recipient: "team@example.com",
          message:
            "Workflow notification: Order processing completed. AI evaluation: {{steps.AI Agent.content}}",
        },
      },
    },
  },
];

const EDGE_STYLE = { stroke: "rgba(10,132,255,0.50)", strokeWidth: 1.5 };

const initialEdges: Edge[] = [
  {
    id: "e-trigger-ai",
    source: "trigger-1",
    target: "ai-agent-2",
    sourceHandle: "source",
    targetHandle: "target",
    animated: true,
    style: EDGE_STYLE,
  },
  {
    id: "e-ai-cond",
    source: "ai-agent-2",
    target: "condition-3",
    sourceHandle: "source",
    targetHandle: "target",
    animated: true,
    style: EDGE_STYLE,
  },
  {
    id: "e-cond-notify",
    source: "condition-3",
    target: "notify-4",
    sourceHandle: "true",
    targetHandle: "target",
    animated: true,
    style: EDGE_STYLE,
  },
];

const nodeTypes = {
  workflowNode: WorkflowNode,
};

const COMPACT_EDITOR = "(max-width: 1023px)";

function starterNodes(compact: boolean): Node<WorkflowNodeData>[] {
  const copy: Node<WorkflowNodeData>[] = JSON.parse(JSON.stringify(initialNodes));
  // Default graph is laid out to read top-to-bottom on a narrow display.
  // Saved workflow coordinates are left unchanged when a device rotates.
  return compact
    ? copy.map((node, i) => ({ ...node, position: { x: 60, y: 40 + i * 135 } }))
    : copy;
}

export default function Home() {
  const { isAuthenticated, isLoading } = useAuth();
  const isMounted = useMounted();
  const [guest, setGuest] = useState(false);

  if (!isMounted) {
    return <div className="flex min-h-screen items-center justify-center text-white">Loading Workflow Builder…</div>;
  }
  if (guest) return <WorkflowEditor key="isolated-demo" isDemo onExitDemo={() => setGuest(false)} />;
  if (!isLoading && isAuthenticated) return <WorkflowEditor key="authenticated" />;
  // The local demo does not wait for the remote auth provider to wake up.
  return <LoginScreen onTryDemo={() => setGuest(true)} />;
}

function WorkflowEditor({ isDemo = false, onExitDemo }: { isDemo?: boolean; onExitDemo?: () => void }) {
  const auth = useAuth();
  const user = isDemo ? null : auth.user;
  const organization = isDemo ? null : auth.organization;
  // Local UI permission for simulated approval only; do not mint or attach an auth token.
  const role = isDemo ? "owner" : auth.role;
  const accessToken = isDemo ? null : auth.accessToken;
  const logout = isDemo ? onExitDemo : auth.logout;
  const isLoading = !isDemo && auth.isLoading;
  const isAuthenticated = !isDemo && auth.isAuthenticated;

  const [startedCompact] = useState(() => typeof window !== "undefined" && window.matchMedia(COMPACT_EDITOR).matches);
  const [isCompact, setIsCompact] = useState(startedCompact);
  const [mobilePanel, setMobilePanel] = useState<"nodes" | "inspect" | null>(null);
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  const [workflowName, setWorkflowName] = useState(() => (isDemo ? "AI Workflow Demo" : ""));
  const [nodes, setNodes, onNodesChange] =
    useNodesState<Node<WorkflowNodeData>>(starterNodes(startedCompact));
  const [edges, setEdges, onEdgesChange] =
    useEdgesState<Edge>(initialEdges);
  const [nodeCounter, setNodeCounter] = useState(4);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [isCanvasLocked, setIsCanvasLocked] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);

  useEffect(() => {
    // Switching from a scrolled phone login form should always reveal the editor's header.
    if (startedCompact) window.scrollTo(0, 0);
  }, [startedCompact]);

  useEffect(() => {
    const layout = window.matchMedia(COMPACT_EDITOR);
    const update = () => {
      setIsCompact(layout.matches);
      if (!layout.matches) setMobilePanel(null);
    };
    layout.addEventListener("change", update);
    update();
    return () => layout.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!mobilePanel || !isCompact) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobilePanel(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobilePanel, isCompact]);

  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isLoadingWorkflow, setIsLoadingWorkflow] = useState(false);
  const [isRunningWorkflow, setIsRunningWorkflow] = useState(false);
  const isRunningWorkflowRef = useRef(false);

  // Overall Workflow Execution Observability State
  const [workflowRunStatus, setWorkflowRunStatus] = useState<
    "idle" | "running" | "paused" | "completed" | "failed"
  >("idle");
  const [workflowSummary, setWorkflowSummary] = useState<{
    pausedStepName?: string;
    pausedStepId?: string;
    finalOutput?: string;
    completedCount?: number;
    totalCount?: number;
    durationSec?: number;
  } | null>(null);
  const [isBannerDismissed, setIsBannerDismissed] = useState(false);

  // Live Workflow Run Subscription state
  const [activeWorkflowRunId, setActiveWorkflowRunId] = useState<string | null>(
    null
  );

  const {
    stepRuns: liveStepRuns,
    error: subError,
  } = useWorkflowStepRunsSubscription({
    workflowRunId: activeWorkflowRunId,
    accessToken,
  });

  // Read ?id= from URL on mount and load workflow (for normal users, or reset to clean demo on demo refresh)
  useEffect(() => {
    let ignore = false;

    async function resetDemoSession() {
      const params = new URLSearchParams(window.location.search);
      if (params.has("id")) {
        window.history.replaceState(null, "", window.location.pathname);
      }
      if (!ignore) {
        setWorkflowId(null);
        setWorkflowName("AI Workflow Demo");
        setNodes(starterNodes(startedCompact));
        setEdges(JSON.parse(JSON.stringify(initialEdges)));
        setNodeCounter(4);
        setSelectedNodeId(null);
        setStatusMessage(null);
        setSaveStatus("idle");
        setIsBannerDismissed(true);
        setActiveWorkflowRunId(null);
        setWorkflowRunStatus("idle");
      }
    }

    async function fetchWorkflow(id: string) {
      if (!accessToken) return;

      setIsLoadingWorkflow(true);
      setStatusMessage("Loading workflow...");
      setActiveWorkflowRunId(null);

      try {
        const response = await fetch(`/api/workflows/${id}`, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Failed to load workflow.");
        }

        if (!ignore) {
          setWorkflowId(data.workflow.id);
          setWorkflowName(data.workflow.name || "");
          if (Array.isArray(data.nodes) && data.nodes.length > 0) {
            setNodes(data.nodes);
          }
          if (Array.isArray(data.edges)) {
            setEdges(data.edges);
          }
          setNodeCounter(data.nodes?.length || 3);
          setSelectedNodeId(null);
          setStatusMessage(null);
        }
      } catch (err) {
        const error = err as Error;
        console.error("Load workflow error:", error);
        if (!ignore) {
          setStatusMessage(`Load error: ${error.message}`);
          setSaveStatus("error");
        }
      } finally {
        if (!ignore) {
          setIsLoadingWorkflow(false);
        }
      }
    }

    if (typeof window !== "undefined" && isDemo) {
      resetDemoSession();
      return;
    }

    if (typeof window !== "undefined" && !isLoading && isAuthenticated && accessToken) {

      // Normal non-demo user workflow loading
      const params = new URLSearchParams(window.location.search);
      const idParam = params.get("id");
      if (idParam) {
        fetchWorkflow(idParam);
      }
    }

    return () => {
      ignore = true;
    };
  }, [isDemo, isLoading, isAuthenticated, accessToken, setEdges, setNodes, startedCompact]);

  // Connect handles
  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((currentEdges) =>
        addEdge(
          {
            ...connection,
            sourceHandle: connection.sourceHandle || "source",
            targetHandle: connection.targetHandle || "target",
            animated: true,
            style: EDGE_STYLE,
          },
          currentEdges
        )
      );
    },
    [setEdges]
  );

  const selectNodeForInspection = useCallback((nodeId: string) => {
    setSelectedNodeId(nodeId);
    if (isCompact) setMobilePanel("inspect");
  }, [isCompact]);

  const onNodeClick = useCallback(
    (_: React.MouseEvent, node: Node<WorkflowNodeData>) => {
      // On touch screens tap selects the node without getting in the way of
      // drag/handle gestures. The Inspector is also one tap away in the toolbar.
      setSelectedNodeId(node.id);
      if (!isCompact) setMobilePanel(null);
    },
    [isCompact]
  );

  const onPaneClick = useCallback(() => {
    setSelectedNodeId(null);
  }, []);

  const handleUpdateNodeName = useCallback(
    (id: string, name: string) => {
      setNodes((currentNodes) =>
        currentNodes.map((node) => {
          if (node.id === id) {
            return {
              ...node,
              data: {
                ...node.data,
                label: name,
              },
            };
          }
          return node;
        })
      );
    },
    [setNodes]
  );

  const handleUpdateNodeConfig = useCallback(
    <K extends keyof WorkflowNodeConfig>(
      id: string,
      configKey: K,
      configValue: Partial<NonNullable<WorkflowNodeConfig[K]>>
    ) => {
      setNodes((currentNodes) =>
        currentNodes.map((node) => {
          if (node.id === id) {
            const currentConfig = node.data.config || {};
            const currentSection = (currentConfig[configKey] ||
              {}) as NonNullable<WorkflowNodeConfig[K]>;
            return {
              ...node,
              data: {
                ...node.data,
                config: {
                  ...currentConfig,
                  [configKey]: {
                    ...currentSection,
                    ...configValue,
                  },
                },
              },
            };
          }
          return node;
        })
      );
    },
    [setNodes]
  );

  const addWorkflowNode = useCallback(
    (nodeType: NodeType) => {
      const template = DEFAULT_NODE_CONFIGS[nodeType];
      const newCounter = nodeCounter + 1;
      const newNodeId = `${nodeType.replaceAll("_", "-")}-${newCounter}`;

      const newNode: Node<WorkflowNodeData> = {
        id: newNodeId,
        type: "workflowNode",
        position: isCompact
          ? { x: 60, y: Math.max(0, ...nodes.map(node => node.position.y)) + 135 }
          : {
              x: 180 + (nodes.length % 3) * 220,
              y: 120 + Math.floor(nodes.length / 3) * 140,
            },
        data: {
          label: template.label,
          icon: template.icon,
          nodeType,
          config: JSON.parse(JSON.stringify(template.config)),
        },
      };

      setNodes((currentNodes) => [...currentNodes, newNode]);
      setNodeCounter(newCounter);
      setSelectedNodeId(newNodeId);
      if (isCompact) setMobilePanel("inspect");
    },
    [nodeCounter, nodes, setNodes, isCompact]
  );

  // Delete selected node and its connected edges (respects locked state)
  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      setNodes((currentNodes) => {
        const target = currentNodes.find((n) => n.id === nodeId);
        if (target?.data?.locked) return currentNodes; // locked — ignore
        return currentNodes.filter((n) => n.id !== nodeId);
      });
      setEdges((currentEdges) =>
        currentEdges.filter((e) => e.source !== nodeId && e.target !== nodeId)
      );
      setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    },
    [setNodes, setEdges]
  );

  // Toggle locked state on an individual node
  const handleLockNode = useCallback(
    (nodeId: string) => {
      setNodes((currentNodes) =>
        currentNodes.map((node) =>
          node.id === nodeId
            ? { ...node, data: { ...node.data, locked: !node.data.locked } }
            : node
        )
      );
    },
    [setNodes]
  );

  // Save workflow handler
  const handleSaveWorkflow = async () => {
    const effectiveName = workflowName.trim() || (isDemo ? "AI Workflow Demo" : "");
    if (!effectiveName) {
      setSaveStatus("error");
      setStatusMessage("Please enter a workflow name before saving.");
      return;
    }

    if (isDemo) {
      setSaveStatus("saved");
      setStatusMessage("Demo edits are kept in this tab only. Nothing was saved to a server.");
      return;
    }
    if (!accessToken) {
      setSaveStatus("error");
      setStatusMessage("Authentication token missing. Please sign in again.");
      return;
    }

    setSaveStatus("saving");
    setStatusMessage(null);

    try {
      const response = await fetch("/api/workflows", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          id: workflowId || null,
          name: effectiveName,
          nodes,
          edges,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data?.error || `Failed to save workflow (${response.status}).`);
      }

      setWorkflowId(data.workflow.id);
      setSaveStatus("saved");
      setStatusMessage("Workflow saved successfully!");

      if (typeof window !== "undefined") {
        const newUrl = `${window.location.pathname}?id=${data.workflow.id}`;
        window.history.replaceState(null, "", newUrl);
      }

      setTimeout(() => {
        setSaveStatus("idle");
        setStatusMessage(null);
      }, 3500);
    } catch (err) {
      const error = err as Error;
      console.error("Save workflow error:", error);
      setSaveStatus("error");
      setStatusMessage(error.message || "Failed to save workflow.");
    }
  };

  // Guest execution is a deterministic, in-memory simulation. This branch never
  // calls workflow APIs, opens subscriptions, evaluates arbitrary code or sends
  // credentials, notifications, database statements, external HTTP or LLM calls.
  const demoPending = useRef<{ plan: Node<WorkflowNodeData>[]; index: number; runId: string; lastOutput: Record<string, unknown> } | null>(null);
  const demoCancelled = useRef(false);
  useEffect(() => {
    demoCancelled.current = false;
    return () => { demoCancelled.current = true; };
  }, []);

  const markDemoStep = useCallback((node: Node<WorkflowNodeData>, runId: string, status: StepRunStatus, output?: Record<string, unknown>) => {
    const now = new Date().toISOString();
    setNodes(current => current.map(item => item.id !== node.id ? item : ({
      ...item,
      data: {
        ...item.data,
        executionStatus: status,
        executionError: null,
        stepId: node.id,
        userRole: "owner",
        liveStepRun: {
          id: `${runId}-${node.id}`, workflow_run_id: runId, workflow_step_id: node.id,
          status, output: output ? { ...output, simulated: true } : undefined,
          attempt_count: 1, started_at: now, created_at: now,
          finished_at: status === "completed" || status === "skipped" ? now : null,
        },
      },
    })));
  }, [setNodes]);

  const continueDemo = useCallback(async (
    plan: Node<WorkflowNodeData>[], index: number, runId: string, previous: Record<string, unknown>
  ) => {
    try {
      let lastOutput = previous;
      for (let i = index; i < plan.length; i++) {
        if (demoCancelled.current) return;
        const node = plan[i];
        if (node.data.nodeType === "approval_gate") {
          markDemoStep(node, runId, "paused", { message: "Waiting for a simulated approval" });
          demoPending.current = { plan, index: i, runId, lastOutput };
          setWorkflowRunStatus("paused");
          setWorkflowSummary({ pausedStepId: node.id, pausedStepName: node.data.label });
          setStatusMessage("Simulated run paused for approval.");
          return;
        }
        markDemoStep(node, runId, "running");
        await new Promise(resolve => setTimeout(resolve, 300));
        if (demoCancelled.current) return;
        lastOutput = demoStepOutput(node, lastOutput);
        markDemoStep(node, runId, "completed", lastOutput);
        if (node.data.nodeType === "condition" && lastOutput.evaluatedValue === false) {
          // This preview follows the starter's linear TRUE path only.
          for (const remaining of plan.slice(i + 1)) markDemoStep(remaining, runId, "skipped", { message: "Simulated condition was false" });
          break;
        }
      }
      setWorkflowRunStatus("completed");
      setWorkflowSummary({ completedCount: plan.length, totalCount: plan.length, finalOutput: "Simulated output only" });
      setStatusMessage("Simulation finished. No external actions were performed.");
    } catch (err) {
      setWorkflowRunStatus("failed");
      setStatusMessage(err instanceof Error ? err.message : "Demo simulation failed.");
    } finally {
      isRunningWorkflowRef.current = false;
      setIsRunningWorkflow(false);
    }
  }, [markDemoStep]);

  // Approve step handler for approval_gate nodes
  const handleApproveStep = useCallback(
    async (stepId?: string) => {
      if (isDemo) {
        const pending = demoPending.current;
        if (!pending || isRunningWorkflowRef.current) return;
        const node = pending.plan[pending.index];
        if (stepId && stepId !== node.id) return;
        demoPending.current = null;
        isRunningWorkflowRef.current = true;
        setIsRunningWorkflow(true);
        setWorkflowRunStatus("running");
        markDemoStep(node, pending.runId, "completed", { message: "Simulated approval granted" });
        await continueDemo(pending.plan, pending.index + 1, pending.runId, pending.lastOutput);
        return;
      }
      if (!activeWorkflowRunId || !accessToken) return;

      setIsBannerDismissed(false);
      setIsRunningWorkflow(true);
      setWorkflowRunStatus("running");
      setStatusMessage("Approving step and resuming workflow execution...");

      try {
        const approveRes = await fetch("/api/actions/approve-step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: { name: "approveStep" },
            input: {
              workflow_run_id: activeWorkflowRunId,
              step_id: stepId,
            },
            session_variables: {
              "x-hasura-user-id": user?.id,
              "x-hasura-role": role || "owner",
            },
          }),
        });

        const data = await approveRes.json().catch(() => ({}));
        if (!approveRes.ok || data.status === "failed") {
          setSaveStatus("error");
          setWorkflowRunStatus("failed");
          setStatusMessage(
            data.message || data.error || "Failed to approve workflow step."
          );
          return;
        }

        if (data.status === "paused") {
          setWorkflowRunStatus("paused");
          setWorkflowSummary((prev) => ({
            ...prev,
            pausedStepName: data.output?.pausedStepName || "Approval Gate",
            pausedStepId: data.output?.pausedStepId,
          }));
          setStatusMessage("Step approved! Workflow paused at next approval gate.");
        } else {
          setSaveStatus("saved");
          setWorkflowRunStatus("completed");
          setWorkflowSummary({
            completedCount: nodes.length,
            totalCount: nodes.length,
            finalOutput: typeof data.output === "string" ? data.output : JSON.stringify(data.output),
          });
          setStatusMessage("Step approved! Workflow resumed and completed successfully!");
        }
      } catch (err) {
        const error = err as Error;
        console.error("Approve step error:", error);
        setSaveStatus("error");
        setWorkflowRunStatus("failed");
        setStatusMessage(`Approval error: ${error.message}`);
      } finally {
        setIsRunningWorkflow(false);
      }
    },
    [activeWorkflowRunId, user, role, nodes.length, isDemo, accessToken, markDemoStep, continueDemo]
  );

  // Stable ref for handleApproveStep to avoid triggering re-renders in the live step_runs effect
  const approveStepRef = useRef(handleApproveStep);
  useEffect(() => {
    approveStepRef.current = handleApproveStep;
  });

  // Map live step_runs from WebSocket subscription to canvas workflow nodes
  useEffect(() => {
    if (!liveStepRuns || liveStepRuns.length === 0) return;

    setNodes((currentNodes) => {
      let hasChanges = false;

      const newNodes = currentNodes.map((node) => {
        if (node.data.nodeType === "trigger") {
          // When live step runs are active/received, the Trigger has fired and completed
          const triggerStatus: StepRunStatus = "completed";
          const triggerRunId = `trigger-run-${activeWorkflowRunId || "active"}`;
          const isTriggerEqual =
            node.data.executionStatus === triggerStatus &&
            node.data.liveStepRun?.id === triggerRunId &&
            node.data.userRole === role;

          if (isTriggerEqual) return node;

          hasChanges = true;
          return {
            ...node,
            data: {
              ...node.data,
              executionStatus: triggerStatus,
              executionError: null,
              liveStepRun: {
                id: triggerRunId,
                workflow_run_id: activeWorkflowRunId || "",
                workflow_step_id: node.id,
                status: triggerStatus,
                input: { triggerType: node.data.config?.trigger?.triggerType || "Manual" },
                output: { message: "Trigger executed successfully", channel: node.data.config?.trigger?.triggerType || "Manual" },
                attempt_count: 1,
                started_at: new Date().toISOString(),
                finished_at: new Date().toISOString(),
                created_at: new Date().toISOString(),
              },
              userRole: role,
              onApprove: (...args: Parameters<typeof handleApproveStep>) => approveStepRef.current(...args),
            },
          };
        }

        const matchingStepRun = liveStepRuns.find((sr) => {
          const clientNodeId = (sr.workflow_step?.config as Record<string, unknown> | undefined)?.client_node_id;
          if (clientNodeId && clientNodeId === node.id) return true;
          if (sr.workflow_step_id === node.data.stepId || sr.workflow_step_id === node.id) return true;
          if (sr.workflow_step?.name && sr.workflow_step.name === node.data.label) return true;
          if (node.data.nodeType !== "trigger" && sr.workflow_step_id && node.id.includes(sr.workflow_step_id)) return true;
          return false;
        });

        if (!matchingStepRun) {
          if (node.data.userRole !== role) {
            hasChanges = true;
            return {
              ...node,
              data: {
                ...node.data,
                userRole: role,
                onApprove: (...args: Parameters<typeof handleApproveStep>) => approveStepRef.current(...args),
              },
            };
          }
          return node;
        }

        const isStatusEqual =
          node.data.executionStatus === matchingStepRun.status &&
          node.data.executionError === matchingStepRun.error &&
          node.data.liveStepRun?.id === matchingStepRun.id &&
          node.data.userRole === role;

        if (isStatusEqual) {
          return node;
        }

        hasChanges = true;
        return {
          ...node,
          data: {
            ...node.data,
            executionStatus: matchingStepRun.status,
            executionError: matchingStepRun.error,
            liveStepRun: matchingStepRun,
            userRole: role,
            onApprove: (...args: Parameters<typeof handleApproveStep>) => approveStepRef.current(...args),
          },
        };
      });

      return hasChanges ? newNodes : currentNodes;
    });
  }, [liveStepRuns, activeWorkflowRunId, role, setNodes]);

  // Run workflow handler with Live Subscription integration
  const handleRunWorkflow = async () => {
    if (isRunningWorkflowRef.current || isRunningWorkflow) {
      console.warn("[Run Workflow] Execution already in progress. Ignoring duplicate click.");
      return;
    }
    isRunningWorkflowRef.current = true;
    setIsRunningWorkflow(true);

    if (isDemo) {
      demoPending.current = null;
      setIsBannerDismissed(false);
      setWorkflowSummary(null);
      setWorkflowRunStatus("running");
      setStatusMessage("Running in browser-only simulation mode…");
      const runId = `demo-${Date.now()}`;
      setActiveWorkflowRunId(runId);
      setNodes(current => current.map(node => ({ ...node, data: {
        ...node.data, executionStatus: undefined, executionError: null, liveStepRun: undefined,
      } })));
      try {
        const plan = planDemoRun(nodes, edges);
        await continueDemo(plan, 0, runId, {});
      } catch (err) {
        setWorkflowRunStatus("failed");
        setStatusMessage(err instanceof Error ? err.message : "Unable to start simulation.");
        isRunningWorkflowRef.current = false;
        setIsRunningWorkflow(false);
      }
      return;
    }

    let currentId = workflowId;
    const effectiveName = workflowName.trim() || (isDemo ? "AI Workflow Demo" : "");

    // Phase A: Auto-save workflow before run if it has not been saved yet
    if (!currentId) {
      if (!effectiveName) {
        setSaveStatus("error");
        setStatusMessage("Please name and save your workflow before running.");
        isRunningWorkflowRef.current = false;
        setIsRunningWorkflow(false);
        return;
      }

      setSaveStatus("saving");
      setStatusMessage("Saving workflow before execution...");

      if (!accessToken) {
        setSaveStatus("error");
        setStatusMessage("Authentication token missing. Please sign in again.");
        isRunningWorkflowRef.current = false;
        setIsRunningWorkflow(false);
        return;
      }

      try {
        const response = await fetch("/api/workflows", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            id: null,
            name: effectiveName,
            nodes,
            edges,
          }),
        });

        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          const saveErrMsg = data?.error || `Failed to save workflow (HTTP ${response.status}).`;
          setSaveStatus("error");
          setStatusMessage(`Could not save workflow: ${saveErrMsg}`);
          isRunningWorkflowRef.current = false;
          setIsRunningWorkflow(false);
          return;
        }

        currentId = data.workflow.id;
        setWorkflowId(currentId);
        setSaveStatus("saved");

        if (typeof window !== "undefined") {
          const newUrl = `${window.location.pathname}?id=${currentId}`;
          window.history.replaceState(null, "", newUrl);
        }
      } catch (err) {
        const error = err as Error;
        console.error("Auto-save before run error:", error);
        setSaveStatus("error");
        const isFetch = error.message.toLowerCase().includes("fetch failed");
        setStatusMessage(`Could not save workflow: ${isFetch ? "Network connection to server failed." : error.message}`);
        isRunningWorkflowRef.current = false;
        setIsRunningWorkflow(false);
        return;
      }
    }

    // Phase B: Start execution
    setIsBannerDismissed(false);
    const newRunId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `run-${Date.now()}`;
    setActiveWorkflowRunId(newRunId);

    // Reset previous execution status indicators and mark Trigger as running
    setNodes((currentNodes) =>
      currentNodes.map((node) => ({
        ...node,
        data: {
          ...node.data,
          executionStatus: (node.data.nodeType === "trigger" ? "running" : undefined) as StepRunStatus | undefined,
          executionError: null,
          liveStepRun: node.data.nodeType === "trigger" ? {
            id: `trigger-run-${newRunId}`,
            workflow_run_id: newRunId,
            workflow_step_id: node.id,
            status: "running" as StepRunStatus,
            input: { triggerType: node.data.config?.trigger?.triggerType || "Manual" },
            output: undefined,
            attempt_count: 1,
            started_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          } : undefined,
          userRole: role,
          onApprove: (...args: Parameters<typeof handleApproveStep>) => approveStepRef.current(...args),
        },
      }))
    );

    setWorkflowRunStatus("running");
    setWorkflowSummary(null);
    setStatusMessage("Executing workflow steps in sequence...");

    try {
      const runRes = await fetch("/api/actions/trigger-workflow-run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: { name: "triggerWorkflowRun" },
          input: {
            workflow_id: currentId,
            trigger_type: "manual",
            workflow_run_id: newRunId,
          },
          workflow_run_id: newRunId,
          session_variables: {
            "x-hasura-user-id": user?.id,
            "x-hasura-role": role || "owner",
          },
        }),
      });

      const data = await runRes.json().catch(() => ({}));

      // Fallback: connect subscription to returned run ID if different
      if (data.workflow_run_id && data.workflow_run_id !== newRunId) {
        setActiveWorkflowRunId(data.workflow_run_id);
      }

      if (!runRes.ok || data.status === "failed") {
        setWorkflowRunStatus("failed");
        const failureMsg = data.message || data.error?.message || data.error || `Workflow execution failed (HTTP ${runRes.status}).`;
        setStatusMessage(failureMsg);
        return;
      }

      if (data.status === "paused") {
        setWorkflowRunStatus("paused");
        setWorkflowSummary({
          pausedStepName: data.output?.pausedStepName || "Approval Gate",
          pausedStepId: data.output?.pausedStepId,
          completedCount: 2,
          totalCount: nodes.length,
        });
        setStatusMessage("Workflow paused at Approval Gate. Action required.");
        return;
      }

      setWorkflowRunStatus("completed");
      setWorkflowSummary({
        completedCount: nodes.length,
        totalCount: nodes.length,
        finalOutput: typeof data.output === "string" ? data.output : JSON.stringify(data.output),
      });
      // Ensure all unfailed nodes are marked completed on final completion
      setNodes((currentNodes) =>
        currentNodes.map((node) => ({
          ...node,
          data: {
            ...node.data,
            executionStatus: node.data.executionStatus === "failed" ? "failed" : (node.data.executionStatus || "completed"),
          },
        }))
      );
      setStatusMessage("Workflow run completed successfully!");
    } catch (err) {
      const error = err as Error;
      console.error("Run workflow error:", error);
      setWorkflowRunStatus("failed");
      const isFetch = error.message.toLowerCase().includes("fetch failed");
      setStatusMessage(isFetch ? "Network connection to workflow engine timed out." : `Execution error: ${error.message}`);
    } finally {
      isRunningWorkflowRef.current = false;
      setIsRunningWorkflow(false);
    }
  };

  const rawSelectedNode =
    nodes.find((node) => node.id === selectedNodeId) || null;

  // Direct live step run resolution for selected node to prevent rendering lag
  const selectedNodeStepRun = rawSelectedNode
    ? liveStepRuns?.find((sr) => {
        const clientNodeId = (sr.workflow_step?.config as Record<string, unknown> | undefined)?.client_node_id;
        if (clientNodeId && clientNodeId === rawSelectedNode.id) return true;
        if (sr.workflow_step_id === rawSelectedNode.data.stepId || sr.workflow_step_id === rawSelectedNode.id) return true;
        if (sr.workflow_step?.name && sr.workflow_step.name === rawSelectedNode.data.label) return true;
        if (rawSelectedNode.data.nodeType !== "trigger" && sr.workflow_step_id && rawSelectedNode.id.includes(sr.workflow_step_id)) return true;
        return false;
      })
    : null;

  const selectedNode = rawSelectedNode
    ? {
        ...rawSelectedNode,
        data: {
          ...rawSelectedNode.data,
          liveStepRun: selectedNodeStepRun || rawSelectedNode.data.liveStepRun,
          executionStatus: selectedNodeStepRun?.status || rawSelectedNode.data.executionStatus,
          executionError: selectedNodeStepRun?.error || rawSelectedNode.data.executionError,
          userRole: role,
        },
      }
    : null;

  // Derive live execution status and paused step info directly during render
  const pausedStepRun = liveStepRuns?.find((sr) => sr.status === "paused");
  const failedStepRun = liveStepRuns?.find((sr) => sr.status === "failed");
  const isAllCompleted =
    activeWorkflowRunId &&
    liveStepRuns.length > 0 &&
    liveStepRuns.every((sr) => sr.status === "completed");

  const effectiveWorkflowStatus: "idle" | "running" | "paused" | "completed" | "failed" =
    isRunningWorkflow
      ? "running"
      : pausedStepRun
      ? "paused"
      : failedStepRun
      ? "failed"
      : isAllCompleted
      ? "completed"
      : workflowRunStatus;

  const pausedNode = pausedStepRun
    ? nodes.find(
        (n) =>
          n.data.stepId === pausedStepRun.workflow_step_id ||
          n.id === pausedStepRun.workflow_step_id
      )
    : null;
  const pausedStepName =
    pausedNode?.data.label || workflowSummary?.pausedStepName || "Approval Gate";
  const pausedStepId =
    pausedStepRun?.workflow_step_id || workflowSummary?.pausedStepId;

  // Stable refs for toolbar callbacks so they don't trigger node re-renders
  const lockNodeRef = useRef(handleLockNode);
  const deleteNodeRef = useRef(handleDeleteNode);
  useEffect(() => { lockNodeRef.current = handleLockNode; });
  useEffect(() => { deleteNodeRef.current = handleDeleteNode; });

  // Inject toolbar callbacks + draggable flag into each node's data for render
  const nodesWithCallbacks = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        // Prevent drag when locked
        draggable: !node.data.locked,
        data: {
          ...node.data,
          compactLayout: isCompact,
          onLockToggle: (nodeId: string) => lockNodeRef.current(nodeId),
          onDeleteNode: (nodeId: string) => deleteNodeRef.current(nodeId),
        },
      })),
    [nodes, isCompact]
  );

  // Keyboard Delete/Backspace handler for selected nodes — respects locked state
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Only handle Delete/Backspace when no input/textarea is focused
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      const isEditable = (e.target as HTMLElement)?.isContentEditable;
      if (isEditable) return;

      if ((e.key === "Delete" || e.key === "Backspace") && selectedNodeId) {
        const targetNode = nodes.find((n) => n.id === selectedNodeId);
        if (targetNode?.data?.locked) return; // silently block deletion of locked nodes
        e.preventDefault();
        handleDeleteNode(selectedNodeId);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectedNodeId, nodes, handleDeleteNode]);

  // Editor is mounted only for authenticated users or an isolated local demo.
  return (
    <main className="workflow-editor min-h-screen text-white flex flex-col" style={{ background: "var(--bg-primary)" }}>

      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header className="workflow-header flex h-12 shrink-0 items-center justify-between px-5" style={{
        borderBottom: "1px solid var(--separator-light)",
        background: "rgba(0,0,0,0.80)",
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
      }}>

        {/* Left: Brand logo + workflow name */}
        <div className="workflow-header-name flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <BrandLogo size={26} />
            <span className="hidden sm:block" style={{ fontSize: "var(--text-footnote)", fontWeight: 600, color: "var(--text-secondary)" }}>Workflow Builder</span>
          </div>

          <div className="hidden sm:block shrink-0" style={{ height: "16px", width: "1px", background: "var(--separator-light)" }} />

          {/* Workflow name — editable */}
          <div className="workflow-name-field flex items-center gap-2 min-w-0">
            <input
              aria-label="Workflow name"
              value={workflowName}
              onChange={(e) => {
                setWorkflowName(e.target.value);
                if (saveStatus === "error") { setSaveStatus("idle"); setStatusMessage(null); }
              }}
              placeholder="Untitled workflow"
              className="bg-transparent outline-none min-w-0 max-w-[220px] truncate focus:border-[var(--accent)]"
              style={{
                fontSize: "var(--text-footnote)",
                fontWeight: 500,
                color: "var(--text-primary)",
                borderBottom: "1px solid transparent",
                paddingBottom: "2px",
                transition: "border-color var(--transition-fast)",
              }}
            />
          </div>
        </div>

        {/* Right: Status + Save + Run + User */}
        <div className="workflow-header-actions flex items-center gap-2 shrink-0">

          {/* Save status */}
          {statusMessage && !activeWorkflowRunId && (
            <span className="hidden lg:block transition-all" style={{
              fontSize: "var(--text-caption-2)",
              fontWeight: 500,
              color: saveStatus === "error" ? "var(--destructive)" : saveStatus === "saved" ? "var(--success)" : "var(--text-tertiary)",
            }}>
              {statusMessage}
            </span>
          )}

          {subError && (
            <span className="hidden lg:block" style={{ fontSize: "var(--text-caption-2)", color: "var(--warning)" }}>⚡ {subError}</span>
          )}

          {/* Workflow Guide Button */}
          <button
            id="btn-guide"
            type="button"
            onClick={() => setIsGuideOpen(true)}
            title="Open Workflow Guide"
            className="flex items-center gap-1.5 cursor-pointer transition-all"
            style={{
              borderRadius: "var(--radius-button)",
              border: "1px solid var(--separator-light)",
              background: "transparent",
              padding: "5px 10px",
              fontSize: "var(--text-caption)",
              fontWeight: 500,
              color: "var(--text-secondary)",
            }}
          >
            <span>💡</span>
            <span>Guide</span>
          </button>

          {/* Run Workflow — primary CTA */}
          <button
            id="btn-run"
            onClick={handleRunWorkflow}
            disabled={isRunningWorkflow || saveStatus === "saving"}
            className="flex items-center gap-1.5 text-white disabled:opacity-40 transition-all cursor-pointer active:scale-[0.98]"
            style={{
              borderRadius: "var(--radius-button)",
              background: "var(--accent)",
              padding: "5px 14px",
              fontSize: "var(--text-caption)",
              fontWeight: 600,
            }}
          >
            {isRunningWorkflow ? (
              <>
                <svg className="h-3 w-3 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                Running…
              </>
            ) : (
              <>
                <svg className="h-3 w-3" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z" />
                </svg>
                Run
              </>
            )}
          </button>

          <div className="workflow-header-divider" style={{ height: "16px", width: "1px", background: "var(--separator-light)" }} />

          {/* User + Org */}
          <div className="flex items-center gap-2">
            <div className="text-right hidden lg:block">
              <div className="flex items-center justify-end gap-1.5">
                <span className="truncate max-w-[160px]" style={{ fontSize: "var(--text-caption)", fontWeight: 500, color: "var(--text-secondary)" }}>
                  {isDemo ? "Guest demo" : user?.displayName || user?.email?.split("@")[0] || "User"}
                </span>
                {role && !isDemo && (
                  <span style={{
                    borderRadius: "var(--radius-sm)",
                    background: "var(--accent-dim)",
                    padding: "1px 6px",
                    fontSize: "9px",
                    fontWeight: 600,
                    textTransform: "uppercase" as const,
                    letterSpacing: "0.04em",
                    color: "var(--accent)",
                  }}>
                    {role}
                  </span>
                )}
              </div>
              <p className="text-right truncate max-w-[160px]" style={{ fontSize: "10px", color: "var(--text-tertiary)" }}>
                {organization?.name || "AI Workflow Builder"}
              </p>
            </div>

            <button
              onClick={logout}
              title="Sign out"
              className="transition-all cursor-pointer"
              style={{
                borderRadius: "var(--radius-button)",
                border: "1px solid var(--separator-light)",
                padding: "5px 10px",
                fontSize: "var(--text-caption-2)",
                color: "var(--text-tertiary)",
                background: "transparent",
              }}
            >
              {isDemo ? "Exit demo" : "Sign out"}
            </button>
          </div>
        </div>
      </header>

      {isDemo && (
        <div role="status" className="workflow-guest-status" style={{ background: "var(--accent-dim)", color: "var(--text-primary)", padding: "8px 16px", fontSize: "12px" }}>
          <span className="guest-status-desktop">Guest simulation · Edits stay in this tab. AI, database, HTTP and notification steps use mock outputs; no external actions or real data. The preview follows a linear workflow and stops at a false condition.</span>
          <span className="guest-status-mobile"><strong>Guest simulation</strong> · Mock outputs only. No real data or external actions.</span>
          {statusMessage && <span className="guest-status-message"> — {statusMessage}</span>}
        </div>
      )}
      {!isDemo && statusMessage && (
        <p role="status" className="workflow-mobile-status">{statusMessage}</p>
      )}

      <nav className="workflow-mobile-toolbar" aria-label="Workflow canvas tools">
        <button type="button" aria-controls="workflow-node-palette" aria-expanded={mobilePanel === "nodes"}
          onClick={() => setMobilePanel(value => value === "nodes" ? null : "nodes")}>
          <span aria-hidden="true" className="mobile-tool-icon">＋</span> Add nodes
        </button>
        <button type="button" aria-controls="workflow-node-inspector" aria-expanded={mobilePanel === "inspect"}
          onClick={() => setMobilePanel(value => value === "inspect" ? null : "inspect")}>
          <span aria-hidden="true" className="mobile-tool-icon">☷</span> Inspector
        </button>
        <button type="button" onClick={handleSaveWorkflow} disabled={saveStatus === "saving" || isLoadingWorkflow || isRunningWorkflow}>
          <span aria-hidden="true" className="mobile-tool-icon">✓</span> {saveStatus === "saving" ? "Saving…" : saveStatus === "saved" ? "Saved" : "Save"}
        </button>
      </nav>

      <div className="workflow-body flex flex-1 overflow-hidden">
        {mobilePanel && isCompact && (
          <button type="button" className="workflow-panel-backdrop" aria-label="Close panel" onClick={() => setMobilePanel(null)} />
        )}

        {/* ── Sidebar ─────────────────────────────────────────────────── */}
        <aside id="workflow-node-palette" aria-label="Node palette" className={`workflow-palette w-56 shrink-0 overflow-y-auto flex flex-col ${mobilePanel === "nodes" ? "workflow-panel-open" : ""}`} style={{
          borderRight: "1px solid var(--separator-light)",
          background: "var(--bg-primary)",
        }}>
          <div className="workflow-mobile-panel-header">
            <div><strong>Add nodes</strong><span>Choose a step for your workflow</span></div>
            <button type="button" onClick={() => setMobilePanel(null)} aria-label="Close node palette">✕</button>
          </div>
          <div className="workflow-palette-content flex-1" style={{ padding: "var(--space-4)" }}>

            {/* Nodes section */}
            <p className="workflow-palette-label" style={{
              fontSize: "var(--text-caption-2)",
              fontWeight: 600,
              textTransform: "uppercase" as const,
              letterSpacing: "0.06em",
              color: "var(--text-tertiary)",
              marginBottom: "var(--space-3)",
            }}>
              Add Nodes
            </p>

            <div className="workflow-palette-grid space-y-1">
              {([
                { type: "trigger",      icon: "⚡", label: "Trigger",       desc: "Start of pipeline" },
                { type: "ai_agent",     icon: "🤖", label: "AI Agent",       desc: "Gemini generation" },
                { type: "http_request", icon: "🌐", label: "HTTP Request",   desc: "Call external API" },
                { type: "database",     icon: "🗄️", label: "Database",       desc: "Read or write data" },
                { type: "condition",    icon: "◆",  label: "Condition",      desc: "Branch true/false" },
                { type: "notify",       icon: "📢", label: "Notify",         desc: "Email / Slack / hook" },
                { type: "approval_gate",icon: "🛡️", label: "Approval Gate",  desc: "Pause for approval" },
              ] as const).map(({ type, icon, label, desc }) => (
                <button
                  key={type}
                  onClick={() => addWorkflowNode(type)}
                  className="node-button group"
                  title={desc}
                >
                  <span className="text-base shrink-0 w-5 text-center leading-none">{icon}</span>
                  <div className="min-w-0">
                    <div style={{ fontSize: "var(--text-caption)", fontWeight: 500, lineHeight: 1, color: "var(--text-primary)" }} className="transition-colors">{label}</div>
                    <div style={{ fontSize: "10px", color: "var(--text-tertiary)", marginTop: "3px" }} className="transition-colors">{desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Canvas Lock hint */}
          <div className="workflow-palette-hint" style={{ borderTop: "1px solid var(--separator-light)", padding: "var(--space-4)" }}>
            <p style={{ fontSize: "9px", color: "var(--text-tertiary)", lineHeight: 1.5 }}>
              Select a node to edit its properties. Use the canvas lock to freeze the viewport position.
            </p>
          </div>
        </aside>

        {/* ── Canvas & Timeline ────────────────────────────────────────── */}
        <section className="workflow-canvas-section flex-1 relative flex flex-col min-w-0">
          <div className="workflow-canvas-hint">
            Drag canvas · Pinch to zoom · Select a node, then Inspector
          </div>

          {/* ── Execution banners ── */}
          {effectiveWorkflowStatus === "paused" && !isBannerDismissed && (
            <div className="workflow-execution-banner absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[92%] max-w-xl animate-fade-in-up" style={{
              borderRadius: "var(--radius-panel)",
              border: "1px solid rgba(255,159,10,0.30)",
              background: "rgba(28,28,30,0.95)",
              backdropFilter: "blur(20px)",
              padding: "12px 16px",
              boxShadow: "var(--shadow-elevated)",
            }}>
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center text-sm" style={{
                    borderRadius: "var(--radius-button)",
                    background: "var(--warning-dim)",
                    color: "var(--warning)",
                  }}>
                    ⏸
                  </div>
                  <div>
                    <p style={{ fontSize: "var(--text-caption)", fontWeight: 600, color: "var(--warning)" }}>Approval Required</p>
                    <p style={{ fontSize: "var(--text-caption-2)", color: "var(--text-secondary)", marginTop: "2px" }}>
                      Paused at <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>&quot;{pausedStepName}&quot;</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {(role === "owner" || role === "editor") ? (
                    <button
                      type="button"
                      onClick={() => handleApproveStep(pausedStepId)}
                      disabled={isRunningWorkflow}
                      className="shrink-0 text-white transition-all cursor-pointer disabled:opacity-50"
                      style={{
                        borderRadius: "var(--radius-button)",
                        background: "var(--success)",
                        padding: "6px 14px",
                        fontSize: "var(--text-caption-2)",
                        fontWeight: 700,
                      }}
                    >
                      {isRunningWorkflow ? "Resuming…" : "Approve & Continue"}
                    </button>
                  ) : (
                    <span style={{ fontSize: "10px", color: "rgba(255,159,10,0.50)" }} className="shrink-0">Owner / Editor required</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsBannerDismissed(true)}
                    className="transition-all cursor-pointer"
                    style={{ fontSize: "var(--text-caption-2)", color: "var(--text-secondary)", padding: "4px 10px", borderRadius: "var(--radius-sm)", background: "transparent", border: "none" }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}

          {effectiveWorkflowStatus === "completed" && !isBannerDismissed && (
            <div className="workflow-execution-banner absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[92%] max-w-xl animate-fade-in-up flex items-center justify-between gap-4" style={{
              borderRadius: "var(--radius-panel)",
              border: "1px solid rgba(48,209,88,0.25)",
              background: "rgba(28,28,30,0.95)",
              backdropFilter: "blur(20px)",
              padding: "12px 16px",
              boxShadow: "var(--shadow-elevated)",
            }}>
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center text-sm font-bold" style={{
                  borderRadius: "var(--radius-button)",
                  background: "var(--success-dim)",
                  color: "var(--success)",
                }}>
                  ✓
                </div>
                <div>
                  <p style={{ fontSize: "var(--text-caption)", fontWeight: 600, color: "var(--success)" }}>Workflow Completed</p>
                  <p style={{ fontSize: "var(--text-caption-2)", color: "var(--text-secondary)", marginTop: "2px" }}>{isDemo ? "Local simulation finished; no external actions performed." : "All steps executed successfully"}</p>
                </div>
              </div>
              <button
                type="button"
                id="btn-dismiss-completed"
                onClick={() => setIsBannerDismissed(true)}
                className="transition-all cursor-pointer"
                style={{ fontSize: "var(--text-caption-2)", color: "var(--text-secondary)", padding: "4px 10px", borderRadius: "var(--radius-sm)", background: "transparent", border: "none" }}
              >
                Dismiss
              </button>
            </div>
          )}

          {effectiveWorkflowStatus === "failed" && !isBannerDismissed && (
            <div className="workflow-execution-banner absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[92%] max-w-xl animate-fade-in-up flex items-center justify-between gap-4" style={{
              borderRadius: "var(--radius-panel)",
              border: "1px solid rgba(255,69,58,0.25)",
              background: "rgba(28,28,30,0.95)",
              backdropFilter: "blur(20px)",
              padding: "12px 16px",
              boxShadow: "var(--shadow-elevated)",
            }}>
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center text-sm font-bold" style={{
                  borderRadius: "var(--radius-button)",
                  background: "var(--destructive-dim)",
                  color: "var(--destructive)",
                }}>
                  ✕
                </div>
                <div>
                  <p style={{ fontSize: "var(--text-caption)", fontWeight: 600, color: "var(--destructive)" }}>Execution Failed</p>
                  <p className="truncate max-w-[340px]" style={{ fontSize: "var(--text-caption-2)", color: "var(--text-secondary)", marginTop: "2px" }}>
                    {failedStepRun?.error || statusMessage || "A workflow step encountered an error."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                id="btn-dismiss-failed"
                onClick={() => setIsBannerDismissed(true)}
                className="transition-all cursor-pointer"
                style={{ fontSize: "var(--text-caption-2)", color: "var(--text-secondary)", padding: "4px 10px", borderRadius: "var(--radius-sm)", background: "transparent", border: "none" }}
              >
                Dismiss
              </button>
            </div>
          )}

          {/* ── ReactFlow Canvas ── */}
          <div className="workflow-canvas flex-1 relative">
            <ReactFlow
              nodes={nodesWithCallbacks}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={onNodeClick}
              onPaneClick={onPaneClick}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: isCompact ? 0.18 : 0.1 }}
              minZoom={isCompact ? 0.18 : 0.5}
              connectOnClick
              connectionRadius={isCompact ? 34 : 20}
              zoomOnPinch={!isCanvasLocked}
              zoomOnDoubleClick={!isCompact && !isCanvasLocked}
              proOptions={{ hideAttribution: true }}
              // Canvas lock: only freezes pan & scroll-zoom; node selection and per-node locks remain independent
              panOnDrag={!isCanvasLocked}
              zoomOnScroll={!isCanvasLocked}
              panOnScroll={false}
              style={{ background: "var(--bg-primary)" }}
            >
              {/* Subtle dot grid */}
              <Background
                gap={28}
                size={1}
                color="rgba(255,255,255,0.04)"
              />

              {/* Controls — Canvas Lock seamlessly integrated as a unified ControlButton */}
              <Controls showInteractive={false}>
                <ControlButton
                  onClick={() => setIsCanvasLocked((v) => !v)}
                  title={isCanvasLocked ? "Canvas locked — click to unlock viewport navigation" : "Lock canvas viewport position"}
                  aria-label={isCanvasLocked ? "Unlock canvas" : "Lock canvas"}
                  style={isCanvasLocked ? { color: "var(--warning)", background: "var(--warning-dim)" } : {}}
                >
                  {isCanvasLocked ? (
                    <svg className="h-3.5 w-3.5 fill-current" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
                    </svg>
                  ) : (
                    <svg className="h-3.5 w-3.5 fill-current" viewBox="0 0 20 20">
                      <path d="M10 2a5 5 0 00-5 5v2a2 2 0 00-2 2v5a2 2 0 002 2h10a2 2 0 002-2v-5a2 2 0 00-2-2H7V7a3 3 0 015.905-.75 1 1 0 001.937-.5A5.002 5.002 0 0010 2z" />
                    </svg>
                  )}
                </ControlButton>
              </Controls>

              {!isCompact && <MiniMap
                nodeColor="rgba(10,132,255,0.30)"
                maskColor="rgba(0,0,0,0.70)"
                className="opacity-80 hover:opacity-100 transition-opacity"
              />}
            </ReactFlow>
          </div>

          {/* ── Execution Timeline ── */}
          <ExecutionTimeline
            nodes={nodes}
            edges={edges}
            selectedNodeId={selectedNodeId}
            onSelectNode={selectNodeForInspection}
            onApproveStep={handleApproveStep}
            userRole={role}
            isRunning={isRunningWorkflow}
            workflowStatus={effectiveWorkflowStatus}
            activeRunId={activeWorkflowRunId}
          />
        </section>

        {/* ── Properties Panel ── */}
        <div id="workflow-node-inspector" aria-label="Node inspector" className={`workflow-inspector-wrap ${mobilePanel === "inspect" ? "workflow-panel-open" : ""}`}>
          <div className="workflow-mobile-panel-header">
            <div><strong>Inspector</strong><span>{selectedNode ? selectedNode.data.label : "Select a node from the canvas or timeline"}</span></div>
            <button type="button" onClick={() => setMobilePanel(null)} aria-label="Close inspector">✕</button>
          </div>
        <NodePropertiesPanel
          selectedNode={selectedNode}
          onUpdateNodeName={handleUpdateNodeName}
          onUpdateNodeConfig={handleUpdateNodeConfig}
          onDeselectNode={() => { setSelectedNodeId(null); if (isCompact) setMobilePanel(null); }}
          onDeleteNode={handleDeleteNode}
          onApproveStep={handleApproveStep}
          onSave={handleSaveWorkflow}
          saveStatus={saveStatus}
          isSavingDisabled={isLoadingWorkflow || isRunningWorkflow}
        />
        </div>
      </div>

      {/* ── Interactive Workflow Walkthrough Modal ── */}
      <WorkflowGuide
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
      />
    </main>
  );
}