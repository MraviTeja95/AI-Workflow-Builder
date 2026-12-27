import type { Edge, Node } from "@xyflow/react";
import type { WorkflowNodeData } from "@/types/workflow";

// A safe, intentionally small preview: one connected acyclic linear workflow.
// Reject branching or disconnected nodes rather than pretending to execute them.
export function planDemoRun(nodes: Node<WorkflowNodeData>[], edges: Edge[]): Node<WorkflowNodeData>[] {
  const triggers = nodes.filter(node => node.data.nodeType === "trigger");
  if (triggers.length !== 1) throw new Error("Guest preview needs exactly one Trigger.");
  const byId = new Map(nodes.map(node => [node.id, node]));
  const seen = new Set<string>();
  const ordered: Node<WorkflowNodeData>[] = [];
  let current: Node<WorkflowNodeData> | undefined = triggers[0];
  while (current) {
    if (seen.has(current.id)) throw new Error("Remove the cycle before running the guest preview.");
    seen.add(current.id);
    ordered.push(current);
    const outgoing = edges.filter(edge => edge.source === current!.id);
    if (outgoing.length > 1) throw new Error("Guest preview supports one linear path; branching needs the authenticated engine.");
    current = outgoing.length ? byId.get(outgoing[0].target) : undefined;
  }
  if (ordered.length !== nodes.length || edges.length !== nodes.length - 1) {
    throw new Error("Connect all demo nodes into one linear path starting at Trigger.");
  }
  return ordered;
}

export function demoStepOutput(node: Node<WorkflowNodeData>, previous: Record<string, unknown>): Record<string, unknown> {
  const config = node.data.config;
  switch (node.data.nodeType) {
    case "trigger":
      return { message: "Simulated manual trigger", orderId: "ORD-DEMO", amount: 1499 };
    case "ai_agent":
      return { content: "ORDER STATUS: APPROVED — sample AI response (simulated, no model called)", model: "Mock" };
    case "condition": {
      const rule = config.condition;
      const field = rule?.field || "content";
      const actual = String(previous[field] ?? "");
      const expected = String(rule?.value ?? "");
      let result: boolean;
      switch (rule?.operator || "contains") {
        case "contains": result = actual.includes(expected); break;
        case "not_contains": result = !actual.includes(expected); break;
        case "equals": result = actual === expected; break;
        case "not_equals": result = actual !== expected; break;
        case "starts_with": result = actual.startsWith(expected); break;
        case "ends_with": result = actual.endsWith(expected); break;
        case "greater_than": result = Number(actual) > Number(expected); break;
        case "less_than": result = Number(actual) < Number(expected); break;
        case "is_empty": result = !actual; break;
        case "is_not_empty": result = !!actual; break;
        default: throw new Error("Unsupported demo condition.");
      }
      return { result, evaluatedValue: result, selectedBranch: result ? "true" : "false", message: "Structured comparison only (no expression executed)" };
    }
    case "notify":
      return { channel: config.notify?.channel || "Email", messageId: "SIMULATED — nothing sent", message: "Mock notification; no delivery" };
    case "http_request":
      return { status: 200, statusText: "Simulated response only", data: { message: "No HTTP request sent" } };
    case "database":
      return { operation: config.database?.operation || "SELECT", table: "demo (mock)", rowCount: 0, rows: [], message: "No database statement executed" };
    case "approval_gate":
      return { message: "Simulated approval granted" };
  }
}
