# 07 — LLM Gateway and BYOK (v1.0)

## Adapters (`packages/llm`)
Interface: `chat({messages, model, temperature, maxTokens, stream}) → AsyncIterable<Delta>`; `embed(texts[]) → number[][]`; `verify() → {ok, models[]}`; `estimateCost(tokensIn, tokensOut, model)`.
- `openai-compatible`: base URL + key; covers OpenAI (`https://api.openai.com/v1`), OpenRouter, Groq, DeepSeek, Qwen/DashScope, Mistral, Together, Azure (base URL with deployment path + `api-key` header variant), Ollama/vLLM.
- `anthropic`: Messages API, streaming, system prompt field, `max_tokens` required.
- `gemini`: Generative Language API, streaming, safety settings default.
- Model list per provider fetched on verify when the API supports it, else a curated list in `models.ts` with context windows and prices.

## Key vault
- Envelope encryption: per-account DEK (AES-256-GCM) wrapped by `MASTER_KEY`; `providerKeys.encryptedSecret = {iv, ct, tag, dekId}`. Decrypt only inside the gateway; never log; never return.
- Verify on save: one cheap call (`models` list or a 1-token completion); store `last4`, `status`.
- Rotation: re-wrap job for DEKs when `MASTER_KEY` rotates.

## Trial key
`TRIAL_OPENAI_KEY` (our key), model `gpt-4o-mini`, 50 messages per account (`trial:{accountId}` counter), playground only. Widget publish requires a customer key.

## Cost estimation
Price table per model (input/output per 1M tokens) in `models.ts`; `usageEvents.estCostCents` computed per call; dashboard sums (v1.1). Unknown model → null cost, flagged.

## Recommended defaults per template
support → `gpt-4o-mini` / `claude-3-5-haiku` / `gemini-2.0-flash`; docs → same; sales → `gpt-4o`. Shown as suggestions in the builder.

## Acceptance
- G1: Each adapter passes the shared contract suite (stream, stop, error mapping, token usage).
- G2: Key never appears in logs (grep test) or API responses.
- G3: Invalid key → `status=invalid` and widget shows "This assistant is temporarily unavailable" with an owner-only detail.
