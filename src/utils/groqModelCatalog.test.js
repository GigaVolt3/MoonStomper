import { describe, it, expect } from 'vitest';
import {
  parseGroqDocsHtml,
  mergeModelData,
  buildDiscoveredChain,
  parseEvaluationResponse,
  aggregateEvaluations,
  isCatalogRefreshDue,
  shouldEvaluateCatalogModel,
  catalogRecord,
} from './groqModelCatalog.js';

const DOCS_HTML = `
<table><tbody>
<tr>
  <td><div><div id="openai/gpt-oss-20b" class="flex flex-col"><div><a href="/x">GPT OSS 20B</a></div><span>openai/gpt-oss-20b</span></div></div></td>
  <td>1000</td>
  <td><div><span>$0.075 input</span><span>$0.30 output</span></div></td>
  <td><div><span>250K TPM</span><span>1K RPM</span></div></td>
  <td>131,072</td>
  <td>65,536</td>
  <td>-</td>
</tr>
<tr>
  <td><div><div id="qwen/qwen3.8-27b" class="flex flex-col"><div><a href="/x">Qwen 3.8 27B</a></div></div></div></td>
  <td>450</td>
  <td><div><span>$0.80 input</span><span>$4.00 output</span></div></td>
  <td><div><span>250K TPM</span><span>1K RPM</span></div></td>
  <td>131,072</td>
  <td>16,384</td>
  <td>20 MB</td>
</tr>
<tr>
  <td><div><div id="whisper-large-v3" class="flex flex-col"><div><a href="/x">Whisper</a></div></div></div></td>
  <td>-</td>
  <td><div><span>$0.111 input</span><span>$0 output</span></div></td>
  <td><div><span>100K TPM</span><span>1K RPM</span></div></td>
  <td>448</td>
  <td>-</td>
  <td>100 MB</td>
</tr>
</tbody></table>
<h2 id="deprecated-models">Deprecated Models</h2>
<table><tbody>
<tr>
  <td><div><div id="old/model" class="flex flex-col"><div><a href="/x">Old</a></div></div></div></td>
  <td>1</td><td>$1 input $1 output</td><td>1K TPM 1K RPM</td><td>8,192</td><td>1,024</td><td>-</td>
</tr>
</tbody></table>
`;

describe('parseGroqDocsHtml', () => {
  it('still parses rows when the model div has no flex CSS class', () => {
    const html = DOCS_HTML.replaceAll(' class="flex flex-col"', '');
    const models = parseGroqDocsHtml(html);
    expect(models.map((model) => model.modelId)).toContain('openai/gpt-oss-20b');
  });

  it('parses official model details and excludes deprecated rows', () => {
    const models = parseGroqDocsHtml(DOCS_HTML);
    expect(models.map((model) => model.modelId)).toEqual([
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
      'whisper-large-v3',
    ]);

    const gpt = models.find((model) => model.modelId === 'openai/gpt-oss-20b');
    expect(gpt).toMatchObject({
      displayName: 'GPT OSS 20B',
      tpm: 250000,
      rpm: 1000,
      contextWindow: 131072,
      maxCompletionTokens: 65536,
      speedTps: 1000,
      priceInputPerM: 0.075,
      priceOutputPerM: 0.3,
      chatCapable: true,
    });

    expect(models.find((model) => model.modelId === 'whisper-large-v3').chatCapable).toBe(false);
  });
});

describe('mergeModelData', () => {
  it('marks docs models absent from the live API inactive and keeps API-only models', () => {
    const docs = parseGroqDocsHtml(DOCS_HTML);
    const merged = mergeModelData(docs, {
      data: [
        { id: 'openai/gpt-oss-20b', active: true, context_window: 131072, owned_by: 'openai' },
        { id: 'new/chat-model', active: true, context_window: 32000, owned_by: 'new' },
      ],
    });

    expect(merged.find((model) => model.modelId === 'openai/gpt-oss-20b').active).toBe(true);
    expect(merged.find((model) => model.modelId === 'qwen/qwen3.8-27b').active).toBe(false);
    expect(merged.find((model) => model.modelId === 'new/chat-model')).toMatchObject({
      source: 'api',
      active: true,
      chatCapable: true,
    });
  });
});

describe('buildDiscoveredChain', () => {
  it('orders active chat models by priority and excludes base models', () => {
    const chain = buildDiscoveredChain([
      { modelId: 'base/model', chatCapable: true, active: true, priority: 100 },
      { modelId: 'a/model', chatCapable: true, active: true, priority: 90 },
      { modelId: 'b/model', chatCapable: true, active: false, priority: 99 },
      { modelId: 'c/model', chatCapable: true, active: true, priority: 95 },
      { modelId: 'guard/model', chatCapable: false, active: true, priority: 99 },
    ], ['base/model']);

    expect(chain).toEqual(['c/model', 'a/model']);
  });
});

describe('model evaluation', () => {
  it('parses fenced JSON and filters non-candidates', () => {
    const parsed = parseEvaluationResponse(
      '```json\n{"models":[{"id":"a/model","chat_capable":true,"priority":80,"tier":"balanced","reason":"good"},{"id":"not/candidate","priority":99}]}\n```',
      ['a/model']
    );
    expect(parsed).toEqual([{
      modelId: 'a/model',
      chatCapable: true,
      priority: 80,
      tier: 'balanced',
      reason: 'good',
    }]);
  });

  it('takes median priority and rejects when most evaluators say non-chat', () => {
    const candidates = [
      { modelId: 'a/model', contextWindow: 131072, speedTps: 500 },
      { modelId: 'b/model', contextWindow: 8192 },
    ];
    const evaluations = [
      {
        modelId: 'eval/one',
        rankings: [
          { modelId: 'a/model', chatCapable: true, priority: 80, tier: 'balanced' },
          { modelId: 'b/model', chatCapable: false, priority: 30 },
        ],
      },
      {
        modelId: 'eval/two',
        rankings: [
          { modelId: 'a/model', chatCapable: true, priority: 60, tier: 'fast' },
          { modelId: 'b/model', chatCapable: false, priority: 50 },
        ],
      },
    ];

    const result = aggregateEvaluations(candidates, evaluations);
    expect(result.find((entry) => entry.modelId === 'a/model')).toMatchObject({
      chatCapable: true,
      priority: 70,
    });
    expect(result.find((entry) => entry.modelId === 'b/model').chatCapable).toBe(false);
  });
});

describe('catalogRecord', () => {
  it('preserves catalog fields that are absent from fresh docs data', () => {
    const record = catalogRecord(
      { modelId: 'a/model', active: true, chatCapable: true, tpm: 1000 },
      999,
      {
        displayName: 'A Model',
        ownedBy: 'owner',
        source: 'docs',
        chatCapable: false,
        priority: 77,
        tier: 'balanced',
        reason: 'evaluated',
        evaluationJson: '{"votes":3}',
        rpd: 500,
        firstSeenAt: 123,
        evaluatedAt: 456,
      }
    );

    expect(record).toMatchObject({
      displayName: 'A Model',
      ownedBy: 'owner',
      source: 'docs',
      chatCapable: 0,
      tpm: 1000,
      rpd: 500,
      priority: 77,
      tier: 'balanced',
      reason: 'evaluated',
      evaluationJson: '{"votes":3}',
      firstSeenAt: 123,
      updatedAt: 999,
      evaluatedAt: 456,
    });
  });
});

describe('shouldEvaluateCatalogModel', () => {
  const activeChat = { modelId: 'new/model', chatCapable: true, active: true };

  it('evaluates new and reactivated models', () => {
    expect(shouldEvaluateCatalogModel(activeChat, null)).toBe(true);
    expect(shouldEvaluateCatalogModel(activeChat, { active: false, chatCapable: true })).toBe(true);
  });

  it('does not retry rejected or unchanged models every refresh', () => {
    expect(shouldEvaluateCatalogModel(activeChat, { active: true, chatCapable: false })).toBe(false);
    expect(shouldEvaluateCatalogModel(activeChat, { active: true, chatCapable: true })).toBe(false);
  });

  it('evaluates non-base models on bootstrap only', () => {
    expect(shouldEvaluateCatalogModel(activeChat, { active: true, chatCapable: true }, {
      isBootstrap: true,
      baseChain: ['base/model'],
    })).toBe(true);
    expect(shouldEvaluateCatalogModel({ ...activeChat, modelId: 'base/model' }, {
      active: true,
      chatCapable: true,
    }, {
      isBootstrap: true,
      baseChain: ['base/model'],
    })).toBe(false);
  });
});

describe('isCatalogRefreshDue', () => {
  it('refreshes only after the 24h window', () => {
    const now = Date.now();
    expect(isCatalogRefreshDue(0, now, 24 * 60 * 60 * 1000)).toBe(true);
    expect(isCatalogRefreshDue(now - 23 * 60 * 60 * 1000, now, 24 * 60 * 60 * 1000)).toBe(false);
    expect(isCatalogRefreshDue(now - 25 * 60 * 60 * 1000, now, 24 * 60 * 60 * 1000)).toBe(true);
  });
});
