/**
 * docs/07-llm-gateway.md § Cost estimation · docs/06 § Context budgeting.
 */
import { describe, expect, it } from 'vitest';

import {
  contextWindowFor,
  estimateCostCents,
  FALLBACK_CONTEXT_WINDOW,
  findModel,
  miniModelFor,
  MODELS,
  PRICES_AS_OF,
  TEMPLATE_DEFAULTS,
} from './models';

describe('model catalogue', () => {
  it('declares no model twice', () => {
    const ids = MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every model a context window, an output cap and a price', () => {
    // Collected rather than asserted in the loop, so a failure names every offender at once
    // instead of stopping at the first.
    const problems = MODELS.flatMap((model) => {
      const issues: string[] = [];
      if (model.contextWindow <= 0) issues.push(`${model.id}: no context window`);
      if (model.inputPricePerMillion < 0) issues.push(`${model.id}: negative input price`);
      if (model.outputPricePerMillion < 0) issues.push(`${model.id}: negative output price`);
      if (model.embedding) {
        if (!model.dimensions) issues.push(`${model.id}: embedding model without dimensions`);
      } else if (model.maxOutputTokens <= 0) {
        issues.push(`${model.id}: no output cap`);
      }
      return issues;
    });
    expect(problems).toEqual([]);
  });

  it('dates the price table, because prices go stale', () => {
    expect(PRICES_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('offers a mini model for every chat provider', () => {
    const minis = (['openai', 'anthropic', 'gemini'] as const).map((provider) => ({
      provider,
      mini: findModel(miniModelFor(provider))?.mini === true,
    }));
    expect(minis.filter((entry) => !entry.mini)).toEqual([]);
  });

  it('names a real model in every template default', () => {
    const missing = Object.entries(TEMPLATE_DEFAULTS).flatMap(([template, byProvider]) =>
      Object.entries(byProvider)
        .filter(([, id]) => findModel(id) === undefined)
        .map(([provider, id]) => `${template}/${provider} → ${id}`),
    );
    expect(missing).toEqual([]);
  });
});

describe('cost estimation', () => {
  it('computes integer cents', () => {
    // gpt-4o: $2.50/1M in, $10/1M out. 1M in + 100k out = $2.50 + $1.00 = $3.50 = 350c.
    expect(estimateCostCents(1_000_000, 100_000, 'gpt-4o')).toBe(350);
  });

  it('rounds a sub-cent call to zero rather than inventing a fraction', () => {
    expect(estimateCostCents(100, 100, 'gpt-4o-mini')).toBe(0);
  });

  it('returns null for an unknown model, so the caller can flag it', () => {
    // A compatible endpoint's model ids are not in the curated table. A confident zero would
    // silently understate the usage dashboard; null is honest.
    expect(estimateCostCents(1_000_000, 1_000_000, 'some-selfhosted-model')).toBeNull();
  });

  it('charges nothing for output on an embedding model', () => {
    expect(estimateCostCents(1_000_000, 0, 'text-embedding-3-small')).toBe(2);
  });
});

describe('context windows', () => {
  it('reads the table', () => {
    expect(contextWindowFor('claude-sonnet-4-5')).toBe(200_000);
  });

  it('falls back to 16k for an unknown model, as docs/06 specifies', () => {
    expect(contextWindowFor('mystery-model')).toBe(FALLBACK_CONTEXT_WINDOW);
  });
});
