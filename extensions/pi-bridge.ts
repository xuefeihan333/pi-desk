/**
 * PI bridge extension.
 *
 * PI loads this file with `pi --mode rpc --extension <path>` for its own
 * pi processes only; nothing is installed into the user's pi config.
 *
 * It fills a gap in pi's RPC surface that the desktop shell cannot see:
 *
 * Context and usage for the meter above the composer: last turn's tokens,
 * current context usage, the prompt-cache lifetime, whether the provider
 * bills a subscription, and plan limits from provider response headers.
 * Published as JSON through `setStatus("harbor:usage", ...)`, which RPC
 * forwards to the shell as an `extension_ui_request`.
 *
 * Adapted from pi-gpui's `extensions/pi-gpui-bridge.ts`.
 */
const STATUS_KEY = "harbor:usage";

interface PlanLimit {
	windowMinutes: number;
	usedPercent: number;
}

export default function (pi: any) {
	let planLimits: { provider: string; limits: PlanLimit[] } | undefined;

	// Some upstreams (especially Responses -> Chat Completions gateways) emit tool_call
	// deltas with empty `id`/`name`. Persisted into history, those break subsequent turns
	// on strict providers ("Missing required parameter: input[N].call_id", or orphan
	// function_call_output errors). Repair the transcript before every LLM call.
	pi.on("context", (event: any) => {
		try {
			if (!Array.isArray(event?.messages)) return undefined;
			const repaired = sanitizeToolHistory(event.messages);
			// Pi replaces the visible transcript with whatever we return. An empty
			// result would therefore wipe the whole conversation, so keep the
			// original history instead of handing back an empty list.
			if (repaired.length === 0 && event.messages.length > 0) return undefined;
			return { messages: repaired };
		} catch {
			return undefined;
		}
	});

	if (typeof pi.registerCommand === "function") {
		pi.registerCommand("pi-navigate", {
			description: "Internal: PI Desktop session tree navigation",
			handler: async (args: string, ctx: any) => {
				const [targetId, mode] = String(args ?? "").trim().split(/\s+/);
				if (!targetId) return "missing entry id";
				await ctx.waitForIdle?.();
				const result = await ctx.navigateTree(targetId, { summarize: mode === "summarize" });
				const status = result?.cancelled ? "cancelled" : "done";
				try {
					ctx.ui?.setStatus?.("harbor:navigate", JSON.stringify({ targetId, status, at: Date.now() }));
				} catch {}
				return result?.cancelled ? "cancelled" : "handled";
			},
		});
	}

	if (typeof pi.registerTool === "function") {
		pi.registerTool({
			name: "plan_steps",
			label: "Plan Steps",
			description:
				"Show and update a concise live step checklist card in the PI Desktop UI for multi-step tasks.",
			promptSnippet: "Show and update a live step checklist card for multi-step tasks",
			promptGuidelines: [
				"Use plan_steps only for multi-step tasks (3+ distinct actions like reading, editing, testing, or researching). Skip it for quick Q&A or single-step replies.",
				"Call plan_steps at the start of a multi-step task with the full ordered list (first step in_progress, rest pending), update it as each step finishes, and mark all done before the final reply. Always send the full list each call.",
			],
			parameters: {
				type: "object",
				properties: {
					steps: {
						type: "array",
						description: "Full ordered checklist (at most 10 steps). Replaces the previous list.",
						items: {
							type: "object",
							properties: {
								title: { type: "string", description: "Short imperative step title (2-8 words)." },
								status: {
									type: "string",
									enum: ["pending", "in_progress", "done", "skipped", "failed"],
									description: "Current status of this step.",
								},
							},
							required: ["title", "status"],
							additionalProperties: false,
						},
					},
				},
				required: ["steps"],
				additionalProperties: false,
			},
			async execute(_toolCallId: string, params: { steps?: Array<{ title?: string; status?: string }> }) {
				const raw = Array.isArray(params?.steps) ? params.steps : [];
				const allowed = new Set(["pending", "in_progress", "done", "skipped", "failed"]);
				const steps = raw
					.slice(0, 12)
					.map((item) => ({
						title: String(item?.title ?? "").trim().slice(0, 120),
						status: allowed.has(String(item?.status)) ? String(item?.status) : "pending",
					}))
					.filter((item) => item.title);
				return {
					content: [{ type: "text", text: `Updated ${steps.length} step(s).` }],
					details: { steps },
				};
			},
		});
	}

	const publish = (ctx: any) => {
		try {
			const model = ctx.model;
			if (!model || !ctx.hasUI) return;
			const branch = ctx.sessionManager.getBranch();
			const last = latestAssistantUsage(branch);
			const contextUsage = ctx.getContextUsage?.();
			let cacheTouchedAt: number | undefined;
			if (last && last.provider === model.provider && last.model === model.id) {
				cacheTouchedAt = last.at;
				for (const entry of branch) {
					if (entry?.type !== "usage" || entry?.kind !== "cache_warm" || entry?.provider !== model.provider) continue;
					const at = Date.parse(entry.timestamp);
					if (Number.isFinite(at) && at > cacheTouchedAt) cacheTouchedAt = at;
				}
			}
			let subscription = model.provider === "kimi-coding";
			try {
				subscription ||= Boolean(ctx.modelRegistry?.isUsingOAuth?.(model));
			} catch {}
			ctx.ui.setStatus(
				STATUS_KEY,
				JSON.stringify({
					provider: model.provider,
					model: model.id,
					contextWindow: model.contextWindow,
					contextTokens: contextUsage?.tokens ?? null,
					contextPercent: contextUsage?.percent ?? null,
					lastTurn: last
						? { input: last.input, output: last.output, cacheRead: last.cacheRead, cacheWrite: last.cacheWrite }
						: undefined,
					cacheRetention: process.env.PI_CACHE_RETENTION === "long" ? "long" : "short",
					cacheTouchedAt,
					subscription,
					limits: planLimits && planLimits.provider === model.provider ? planLimits.limits : undefined,
				}),
			);
		} catch {}
	};

	pi.on("turn_end", (_event: any, ctx: any) => publish(ctx));
	pi.on("session_start", (_event: any, ctx: any) => publish(ctx));
	pi.on("session_switch", (_event: any, ctx: any) => publish(ctx));
	pi.on("session_compact", (_event: any, ctx: any) => publish(ctx));
	pi.on("model_select", (_event: any, ctx: any) => publish(ctx));

	// Plan limits arrive as response headers. Reading them here keeps the meter
	// honest when the provider, not the local config, is the source of truth.
	pi.on("after_provider_response", (event: any, ctx: any) => {
		const limits = parsePlanLimits(event?.headers);
		if (!limits) return;
		planLimits = { provider: ctx?.model?.provider ?? event?.provider ?? "", limits };
		publish(ctx);
	});
}

/**
 * Ensures assistant toolCall blocks and toolResult messages are strictly paired
 * and carry non-empty, unique ids/names. Drops orphan toolResults and synthesizes
 * error toolResults for unanswered toolCalls so neither Chat Completions nor
 * Responses API rejects the conversation history.
 */
export function sanitizeToolHistory(messages: any[]): any[] {
	if (!Array.isArray(messages)) return [];
	const usedIds = new Set<string>();
	const result: any[] = [];
	const idPrefix = `call_repair_${Date.now().toString(36)}`;
	let seq = 0;
	const nextId = () => {
		let id = `${idPrefix}_${(seq++).toString(36)}`;
		while (usedIds.has(id)) id = `${id}x`;
		return id;
	};
	const isToolResult = (m: any) => m && m.role === "toolResult";

	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (!msg) continue;

		if (msg.role === "assistant" && Array.isArray(msg.content) && msg.content.some((b: any) => b?.type === "toolCall")) {
			const calls: Array<{ id: string; name: string }> = [];
			let msgChanged = false;
			const newContent = msg.content.map((block: any) => {
				if (block?.type !== "toolCall") return block;
				let id = typeof block.id === "string" ? block.id.trim() : "";
				if (!id || usedIds.has(id)) {
					id = nextId();
					msgChanged = true;
				}
				usedIds.add(id);
				let name = typeof block.name === "string" ? block.name.trim() : "";
				if (!name) {
					name = "unknown_tool";
					msgChanged = true;
				}
				calls.push({ id, name });
				return id !== block.id || name !== block.name ? { ...block, id, name } : block;
			});
			result.push(msgChanged ? { ...msg, content: newContent } : msg);

			const rawResults: any[] = [];
			while (i + 1 < messages.length && isToolResult(messages[i + 1])) {
				rawResults.push(messages[i + 1]);
				i++;
			}

			// Match explicit non-empty ids first, then pair unmatched results positionally.
			const matchedResultToCall = new Map<number, number>();
			const usedCallIdx = new Set<number>();
			for (let r = 0; r < rawResults.length; r++) {
				const tid = typeof rawResults[r]?.toolCallId === "string" ? rawResults[r].toolCallId.trim() : "";
				if (!tid) continue;
				const cIdx = calls.findIndex((c, idx) => c.id === tid && !usedCallIdx.has(idx));
				if (cIdx !== -1) {
					matchedResultToCall.set(r, cIdx);
					usedCallIdx.add(cIdx);
				}
			}
			let nextFreeCall = 0;
			for (let r = 0; r < rawResults.length; r++) {
				let cIdx = matchedResultToCall.get(r);
				if (cIdx === undefined) {
					while (nextFreeCall < calls.length && usedCallIdx.has(nextFreeCall)) nextFreeCall++;
					if (nextFreeCall < calls.length) {
						cIdx = nextFreeCall;
						usedCallIdx.add(cIdx);
					}
				}
				if (cIdx === undefined) continue; // Drop orphan or duplicate toolResult.
				const call = calls[cIdx];
				const raw = rawResults[r];
				result.push(
					raw.toolCallId !== call.id || !raw.toolName
						? { ...raw, toolCallId: call.id, toolName: raw.toolName || call.name }
						: raw,
				);
			}

			// Synthesize error results for any unanswered toolCall so no dangling call remains.
			for (let c = 0; c < calls.length; c++) {
				if (usedCallIdx.has(c)) continue;
				result.push({
					role: "toolResult",
					toolCallId: calls[c].id,
					toolName: calls[c].name,
					content: [
						{
							type: "text",
							text: "Tool result was not recorded (execution was interrupted or the upstream returned an invalid tool call).",
						},
					],
					isError: true,
					timestamp: Date.now(),
				});
			}
			continue;
		}

		// A toolResult not immediately attached to an assistant toolCall turn is an orphan.
		if (isToolResult(msg)) continue;

		result.push(msg);
	}

	return result;
}

interface Usage {
	provider: string;
	model: string;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	at: number;
}

/** The newest assistant usage entry on the current branch. */
function latestAssistantUsage(branch: any[]): Usage | undefined {
	if (!Array.isArray(branch)) return undefined;
	for (let i = branch.length - 1; i >= 0; i--) {
		const entry = branch[i];
		const message = entry?.message ?? entry;
		if (message?.role && message.role !== "assistant") continue;
		const usage = message?.usage ?? entry?.usage;
		if (!usage || typeof usage.input !== "number") continue;
		return {
			provider: message?.provider ?? entry?.provider ?? "",
			model: message?.model ?? entry?.model ?? "",
			input: usage.input ?? 0,
			output: usage.output ?? 0,
			cacheRead: usage.cacheRead ?? 0,
			cacheWrite: usage.cacheWrite ?? 0,
			at: Date.parse(entry?.timestamp ?? message?.timestamp ?? "") || Date.now(),
		};
	}
	return undefined;
}

/** Reads `x-ratelimit-*` style headers into plan windows, if present. */
function parsePlanLimits(headers: Record<string, string> | undefined): PlanLimit[] | undefined {
	if (!headers) return undefined;
	const lowered: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		lowered[k.toLowerCase()] = v;
	}
	const found: PlanLimit[] = [];
	for (const [name, value] of Object.entries(lowered)) {
		const match = /^x-ratelimit-(?:limit|remaining)-(.+)$/.exec(name);
		if (!match) continue;
		const window = match[1];
		const parts = /^(\d+)([mhd])$/.exec(window);
		if (!parts) continue;
		const unit = parts[2];
		const scale = unit === "h" ? 60 : unit === "d" ? 1440 : 1;
		const limit = Number(lowered[`x-ratelimit-limit-${window}`] ?? value);
		const remaining = Number(lowered[`x-ratelimit-remaining-${window}`]);
		if (!Number.isFinite(limit) || !Number.isFinite(remaining) || limit <= 0) continue;
		if (found.some((item) => item.windowMinutes === Number(parts[1]) * scale)) continue;
		const usedPercent = Math.max(0, Math.min(100, Math.round(((limit - remaining) / limit) * 100)));
		found.push({ windowMinutes: Number(parts[1]) * scale, usedPercent });
	}
	return found.length ? found : undefined;
}
