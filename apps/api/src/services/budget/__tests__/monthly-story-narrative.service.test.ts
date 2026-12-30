import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AiCompletionError } from '@service/ai/complete-json';
import type { MonthlyStoryFacts } from '@service/budget/aggregation-types';

import { MonthlyStoryNarrativeService } from '../monthly-story-narrative.service';

const tokens = { completionTokens: 1, promptTokens: 2, totalTokens: 3 };

describe('MonthlyStoryNarrativeService', () => {
  const completeJson = vi.fn();
  const service = new MonthlyStoryNarrativeService({ aiEnabled: () => true, completeJson, logger: { info: vi.fn(), warn: vi.fn() } });

  beforeEach(() => vi.clearAllMocks());

  // The real skeleton sentence for `factsWithOneDriver()` carries both the delta (420.00) and
  // the subject total (1820.00) — see `spendingMoreExpensive` in monthly-story-narrative-skeleton.ts
  // — so a guardrail-passing polished sentence must preserve both numbers, not just the delta.
  it('returns the LLM-polished sentences when the guardrail passes', async () => {
    completeJson.mockResolvedValue({ object: { sentences: ['Julho de 2026 foi 420,00 € mais caro do que o habitual, tendo gasto 1.820,00 € no total.'] }, tokens });
    const result = await service.generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');
    expect(result).toMatchObject({ source: 'llm' });
  });

  it('falls back to the deterministic skeleton when the guardrail rejects a mismatched number', async () => {
    completeJson.mockResolvedValue({ object: { sentences: ['Julho foi 999,00 € mais caro do que o habitual, tendo gasto 1.820,00 € no total.'] }, tokens });
    const result = await service.generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');
    expect(result.source).toBe('skeleton');
  });

  it('falls back to the deterministic skeleton when the LLM call throws', async () => {
    completeJson.mockRejectedValue(new Error('timeout'));
    const result = await service.generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');
    expect(result.source).toBe('skeleton');
  });

  it('falls back to the deterministic skeleton when the LLM returns a malformed object', async () => {
    completeJson.mockResolvedValue({ object: { sentences: 'not an array' }, tokens });
    const result = await service.generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');
    expect(result.source).toBe('skeleton');
  });

  it('returns the deterministic skeleton without calling the model when AI is hidden', async () => {
    const result = await service.generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR', { allowModel: false });

    expect(completeJson).not.toHaveBeenCalled();
    expect(result.source).toBe('skeleton');
    expect(result.sentences.length).toBeGreaterThan(0);
  });

  it('reports the tokens a polish used, for the run cost', async () => {
    completeJson.mockResolvedValue({ object: { sentences: ['Julho de 2026 foi 420,00 € mais caro do que o habitual, tendo gasto 1.820,00 € no total.'] }, tokens: { completionTokens: 40, promptTokens: 160, totalTokens: 200 } });
    const result = await service.generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');
    expect(result.tokens).toEqual({ completionTokens: 40, promptTokens: 160, totalTokens: 200 });
  });

  it('logs the tokens of an answer the model got wrong, which the provider still billed', async () => {
    completeJson.mockRejectedValue(new AiCompletionError('No object generated', { text: 'nonsense', tokens: { completionTokens: 7, promptTokens: 150, totalTokens: 157 } }));
    const logger = { info: vi.fn(), warn: vi.fn() };
    await new MonthlyStoryNarrativeService({ aiEnabled: () => true, completeJson, logger }).generate(factsWithOneDriver(), null, 'July 2026', 'en', 'EUR');
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ completionTokens: 7, outcome: 'failed', promptTokens: 150, totalTokens: 157 }), expect.any(String));
  });

  // The facts are someone's finances: the log gets counts and tokens, never a sentence or a figure.
  it.each([
    ['a polish that passes', () => completeJson.mockResolvedValue({ object: { sentences: ['Julho de 2026 foi 420,00 € mais caro do que o habitual, tendo gasto 1.820,00 € no total.'] }, tokens })],
    ['a polish the guardrail rejects', () => completeJson.mockResolvedValue({ object: { sentences: ['Julho foi 999,00 € mais caro do que o habitual, tendo gasto 1.820,00 € no total.'] }, tokens })],
    ['a failed call whose error carries the model output', () => completeJson.mockRejectedValue(Object.assign(new Error('malformed'), { status: 502, text: 'Julho foi 1.820,00 €' }))],
  ])('keeps the figures out of the log after %s', async (_name, arrange) => {
    arrange();
    const logger = { info: vi.fn(), warn: vi.fn() };
    await new MonthlyStoryNarrativeService({ aiEnabled: () => true, completeJson, logger }).generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');

    const logged = JSON.stringify([...logger.info.mock.calls, ...logger.warn.mock.calls], (_key, value: unknown) => value instanceof Error ? { ...Object.fromEntries(Object.entries(value)), message: value.message } : value);
    expect(logger.info.mock.calls.length + logger.warn.mock.calls.length).toBeGreaterThan(0);
    expect(logged).not.toMatch(/1[.,]?820|420|999|julho/iu);
  });

  it('never returns an empty sentence list even on total LLM failure', async () => {
    completeJson.mockRejectedValue(new Error('boom'));
    const result = await service.generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');
    expect(result.sentences.length).toBeGreaterThan(0);
  });

  it.each([['en', 'English'], ['pt', 'European Portuguese'], ['es', 'Spanish'], ['de', 'German, addressing the reader as "Sie"']] as const)('asks the model to polish a %s story in %s', async (language, name) => {
    completeJson.mockRejectedValue(new Error('boom'));
    await service.generate(factsWithOneDriver(), null, 'julio de 2026', language, 'EUR');
    expect(completeJson.mock.calls[0]?.[0].user).toContain(`Respond in ${name}.`);
  });

  it('produces the Spanish skeleton fallback when language is es', async () => {
    completeJson.mockRejectedValue(new Error('boom'));
    const result = await service.generate(factsWithOneDriver(), null, 'julio de 2026', 'es', 'EUR');
    expect(result).toEqual({ sentences: ['En julio de 2026 gastaste 420,00\u00a0€ más de lo habitual: 1820,00\u00a0€ en total.'], source: 'skeleton' });
  });

  it('produces the English skeleton fallback when language is en', async () => {
    completeJson.mockRejectedValue(new Error('boom'));
    const result = await service.generate(factsWithOneDriver(), null, 'July 2026', 'en', 'EUR');
    expect(result.sentences[0]).toContain('more expensive');
  });
});

// No setting of its own: the story is worded by the model wherever the instance has an AI
// provider, the same route the other AI features take, and in plain sentences otherwise.
describe('MonthlyStoryNarrativeService on the instance AI configuration', () => {
  const AI_KEYS = ['AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'AI_MODEL_MONTHLY_STORY', 'AI_PROVIDER', 'ANTHROPIC_API_KEY', 'AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_API_VERSION', 'AZURE_OPENAI_ENDPOINT'];
  const PROVIDERS: readonly [string, Record<string, string>][] = [
    ['an OpenAI-compatible endpoint', { AI_BASE_URL: 'http://localhost:11434/v1', AI_MODEL: 'llama3.1' }],
    ['Anthropic', { AI_MODEL: 'claude-sonnet-4-5', AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test' }],
    ['Azure OpenAI', { AZURE_OPENAI_API_KEY: 'azure-test-key', AZURE_OPENAI_API_VERSION: '2024-10-21', AZURE_OPENAI_ENDPOINT: 'https://example.openai.azure.com' }],
  ];
  const POLISHED = 'Julho de 2026 foi 420,00 € mais caro do que o habitual, tendo gasto 1.820,00 € no total.';
  const completeJson = vi.fn();
  const serviceOnEnv = () => new MonthlyStoryNarrativeService({ completeJson, logger: { info: vi.fn(), warn: vi.fn() } });
  const configure = (env: Record<string, string>) => {
    for (const key of AI_KEYS) vi.stubEnv(key, '');
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    completeJson.mockResolvedValue({ object: { sentences: [POLISHED] }, tokens });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(PROVIDERS)('words the story with the model when the instance has %s', async (_name, env) => {
    configure(env);
    const result = await serviceOnEnv().generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR');

    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ sentences: [POLISHED], source: 'llm', tokens });
  });

  it('keeps the plain sentences, and calls no model, when the instance has no AI provider', async () => {
    configure({});
    const result = await serviceOnEnv().generate(factsWithOneDriver(), null, 'July 2026', 'en', 'EUR');

    expect(completeJson).not.toHaveBeenCalled();
    expect(result.source).toBe('skeleton');
    expect(result.sentences.length).toBeGreaterThan(0);
  });

  it.each(PROVIDERS)('keeps the plain sentences, and calls no model, for someone who hid AI, with %s configured', async (_name, env) => {
    configure(env);
    const result = await serviceOnEnv().generate(factsWithOneDriver(), null, 'julho de 2026', 'pt', 'EUR', { allowModel: false });

    expect(completeJson).not.toHaveBeenCalled();
    expect(result.source).toBe('skeleton');
    expect(result.sentences.length).toBeGreaterThan(0);
  });
});

function factsWithOneDriver(): MonthlyStoryFacts {
  return { budgetPressure: null, categoryDeltas: [], incomeBaseline: '2000', incomeSubject: '2000', recurringChanges: [], savingsRateBaseline: null, savingsRateSubject: null, spendingBaseline: '1400', spendingSubject: '1820' };
}
