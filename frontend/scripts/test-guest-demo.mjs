import assert from "node:assert/strict";
import { planDemoRun, demoStepOutput } from "../src/lib/demoSimulation.ts";
const node = (id, nodeType, config = {}) => ({ id, type: "workflowNode", position: { x: 0, y: 0 }, data: { label: id, icon: "", nodeType, config }});
const starter = [
  node("trigger", "trigger"),
  node("ai", "ai_agent"),
  node("condition", "condition", { condition: { field: "content", operator: "contains", value: "APPROVED", expression: "throw new Error('Never evaluate')" }}),
  node("notify", "notify", { notify: { channel: "Webhook", recipient: "https://example.invalid", message: "test" }}),
];
const edges = starter.slice(1).map((n, i) => ({ id: String(i), source: starter[i].id, target: n.id }));
assert.deepEqual(planDemoRun([...starter].reverse(), edges).map(n => n.id), starter.map(n => n.id));
const result = starter.reduce((output, n) => demoStepOutput(n, output), {});
assert.equal(result.message, "Mock notification; no delivery");
assert.equal(result.messageId, "SIMULATED — nothing sent");
assert.equal(demoStepOutput(starter[2], { content: "REJECTED" }).evaluatedValue, false);
assert.throws(() => planDemoRun(starter, edges.slice(1)), /Connect all/);
assert.throws(() => planDemoRun(starter, [...edges, { id: "cycle", source: "notify", target: "trigger" }]), /cycle/);
assert.throws(() => planDemoRun(starter, [...edges, { id: "branch", source: "trigger", target: "notify" }]), /linear/);
assert.equal(demoStepOutput(node("db", "database", { database: { operation: "DELETE", tableName: "test", query: "DELETE FROM test" }}), {}).rowCount, 0);
assert.equal(demoStepOutput(node("http", "http_request", { httpRequest: { method: "DELETE", url: "https://example.invalid", headers: "{}", body: "" }}), {}).statusText, "Simulated response only");
console.log("Guest demo test: mock outputs, structured conditions, topological order and safe graph rejection passed");
