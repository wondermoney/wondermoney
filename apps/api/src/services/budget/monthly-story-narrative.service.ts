import { jsonSchema } from 'ai';

import { resolveAiRoute } from '@service/ai/ai-provider';
import { AiCompletionError, completeJson, type CompleteJsonTokens } from '@service/ai/complete-json';
import type { MonthlyStoryFacts } from '@service/budget/aggregation-types';
import { guardrailPasses } from '@service/budget/monthly-story-narrative-guardrail';
import { buildNarrativeSkeleton, type NarrativeLanguage, type NetWorthDriverInput } from '@service/budget/monthly-story-narrative-skeleton';
import logger from '@utils/logger';

export interface MonthlyStoryNarrative {
  sentences: string[];
  source: 'llm' | 'skeleton';
  /** The model's token use, when a model was called and answered. */
  tokens?: CompleteJsonTokens;
}

interface NarrativeLogger { info: (context: object, message: string) => void; warn: (context: object, message: string) => void }

interface PromptClient {
  completeJson: typeof completeJson;
}

/** The language the polish is asked for, named for the model; every narrative language has one. */
const LANGUAGE_NAME: Readonly<Record<NarrativeLanguage, string>> = { de: 'German, addressing the reader as "Sie"', en: 'English', es: 'Spanish', fr: 'French', it: 'Italian', pt: 'European Portuguese' };

const NARRATIVE_SCHEMA = jsonSchema({
  additionalProperties: false,
  properties: { sentences: { items: { type: 'string' }, type: 'array' } },
  required: ['sentences'],
  type: 'object',
});

/**
 * The monthly story's opening sentences. The deterministic skeleton is the template's own text;
 * when the instance has an AI provider for the story (the route the other AI features take, see
 * `services/ai/ai-provider.ts`) and the person has not hidden AI, the model rephrases it, and a
 * guardrail keeps every number and name it was given.
 *
 * Every call logs its outcome with the tokens it used, so the cost of a run is the sum of its
 * `Monthly story narrative` lines. The log never carries a sentence, a figure or a name: these are
 * someone's finances.
 */
export class MonthlyStoryNarrativeService {
  private readonly aiEnabled: () => boolean;
  private readonly client: PromptClient;
  private readonly log: NarrativeLogger;

  constructor(deps: { aiEnabled?: () => boolean; completeJson?: PromptClient['completeJson']; logger?: NarrativeLogger } = {}) {
    this.aiEnabled = deps.aiEnabled ?? (() => resolveAiRoute('monthlyStory').kind !== 'disabled');
    this.client = { completeJson: deps.completeJson ?? completeJson };
    this.log = deps.logger ?? logger;
  }

  async generate(facts: MonthlyStoryFacts, netWorth: NetWorthDriverInput | null, monthLabel: string, language: NarrativeLanguage, currencyCode: string, options: { allowModel?: boolean } = {}): Promise<MonthlyStoryNarrative> {
    const skeleton = buildNarrativeSkeleton(facts, netWorth, monthLabel, language, currencyCode);
    if (skeleton.sentences.length === 0) return { sentences: skeleton.sentences, source: 'skeleton' };
    // The instance has no AI provider: the template's plain sentences.
    if (!this.aiEnabled()) return { sentences: skeleton.sentences, source: 'skeleton' };
    // The person hid AI: the email still goes out, with the deterministic sentences only.
    if (options.allowModel === false) return { sentences: skeleton.sentences, source: 'skeleton' };

    const startedAt = Date.now();
    let tokens: CompleteJsonTokens | undefined;
    try {
      const result = await this.client.completeJson({
        feature: 'monthlyStory',
        schema: NARRATIVE_SCHEMA,
        schemaName: 'monthly_story_narrative',
        temperature: 0.4,
        user: `Rephrase these factual sentences about a household's monthly finances for natural flow and a factual, non-judgmental tone. Do not introduce, drop, or alter any number, category name, or claim not present in the input. Keep the same number of sentences. Respond in ${LANGUAGE_NAME[language]}.\n\nSentences:\n${skeleton.sentences.map((sentence) => `- ${sentence}`).join('\n')}`,
        // The Azure deployment. Off Azure, `AI_MODEL_MONTHLY_STORY` decides.
        azureDeployment: 'gpt-5.4-nano',
      });
      tokens = result.tokens;
      const parsed = result.object as { sentences?: unknown };
      if (!Array.isArray(parsed.sentences) || !parsed.sentences.every((sentence) => typeof sentence === 'string')) throw new Error('malformed_narrative_response');
      const polished = parsed.sentences;
      if (!guardrailPasses(skeleton.sentences, polished)) {
        this.log.warn(usage('guardrail_rejected', skeleton.sentences.length, startedAt, tokens, { polishedSentences: polished.length }), 'Monthly story narrative: the guardrail rejected the model output; using the plain sentences');
        return { sentences: skeleton.sentences, source: 'skeleton', tokens };
      }
      this.log.info(usage('llm', skeleton.sentences.length, startedAt, tokens), 'Monthly story narrative');
      return { sentences: polished, source: 'llm', tokens };
    } catch (error) {
      // An answer that was not a usable object was still billed: its tokens come with the error.
      tokens ??= error instanceof AiCompletionError ? error.tokens : undefined;
      // Only the error's kind: an AI error can carry the model's raw answer, which holds the figures.
      this.log.warn(usage('failed', skeleton.sentences.length, startedAt, tokens, { error: errorKind(error) }), 'Monthly story narrative: the model call failed; using the plain sentences');
      return tokens ? { sentences: skeleton.sentences, source: 'skeleton', tokens } : { sentences: skeleton.sentences, source: 'skeleton' };
    }
  }
}

function errorKind(error: unknown): { name: string; status?: number } {
  if (!(error instanceof Error)) return { name: typeof error };
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? { name: error.name, status } : { name: error.name };
}

function usage(outcome: 'failed' | 'guardrail_rejected' | 'llm', sentences: number, startedAt: number, tokens: CompleteJsonTokens | undefined, extra: Record<string, unknown> = {}) {
  return {
    completionTokens: tokens?.completionTokens ?? 0,
    durationMs: Date.now() - startedAt,
    feature: 'monthlyStory',
    outcome,
    promptTokens: tokens?.promptTokens ?? 0,
    sentences,
    totalTokens: tokens?.totalTokens ?? 0,
    ...extra,
  };
}
