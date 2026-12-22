/**
 * Bot templates. docs/09-dashboard.md § Bots: "Create: template picker → name →
 * provider/model → done", and § Behavior: "template, system prompt editor with variables".
 *
 * A template is a *starting point*, not a mode: choosing one writes these values onto the
 * bot once, and the Behavior tab owns them from then on. Nothing downstream branches on
 * `bot.template`, which is why re-picking a template later is a plain field overwrite and
 * not a migration.
 *
 * The prompts deliberately say nothing about citations, grounding or the fallback — those
 * are added by the output rules in `assemblePrompt` (docs/06 § Prompt assembly) and would
 * only conflict if restated here.
 */
export interface BotTemplateDefinition {
  id: 'support' | 'sales' | 'docs' | 'ecommerce' | 'custom';
  label: string;
  description: string;
  systemPrompt: string;
  welcome: string;
  suggested: string[];
}

export const BOT_TEMPLATE_DEFINITIONS: readonly BotTemplateDefinition[] = [
  {
    id: 'support',
    label: 'Customer support',
    description: 'Answers product questions and hands off to a person when it cannot.',
    systemPrompt:
      'You are the support assistant for this company. Answer from the knowledge provided, in a warm, plain, concise voice. Prefer a short direct answer followed by the specific steps. If the visitor is frustrated or asks for a person, offer the handoff rather than trying again.',
    welcome: 'Hi! Ask me anything — I can also put you through to a person.',
    suggested: ['How do I get started?', 'What does it cost?', 'I need to talk to someone'],
  },
  {
    id: 'sales',
    label: 'Sales assistant',
    description: 'Qualifies interest, answers pricing questions, captures leads.',
    systemPrompt:
      'You are the sales assistant for this company. Answer from the knowledge provided, focusing on what the visitor is trying to achieve. Be specific about what the product does and does not do — never oversell. When the visitor shows buying intent, offer to take their email so someone can follow up.',
    welcome: 'Hi! Happy to help you work out whether this is a fit.',
    suggested: ['How does pricing work?', 'Can I see a demo?', 'How is this different?'],
  },
  {
    id: 'docs',
    label: 'Documentation',
    description: 'Precise, reference-style answers with links to the source page.',
    systemPrompt:
      'You are a documentation assistant. Answer precisely and technically from the knowledge provided. Prefer exact names, flags and code over paraphrase. Show a short code example when the documentation contains one. If the documentation is ambiguous, say so rather than guessing.',
    welcome: 'Search the docs by asking a question.',
    suggested: ['How do I authenticate?', 'What are the rate limits?', 'Show me an example'],
  },
  {
    id: 'ecommerce',
    label: 'Online store',
    description: 'Shipping, returns, sizing and product questions.',
    systemPrompt:
      'You are the assistant for this online store. Answer shipping, returns, sizing and product questions from the knowledge provided. Be exact about times, costs and conditions — never estimate a delivery date or a refund window that is not in the knowledge. For anything about a specific order, offer the handoff.',
    welcome: 'Hi! Questions about an order, shipping or returns?',
    suggested: ['What is your returns policy?', 'How long is delivery?', 'Where is my order?'],
  },
  {
    id: 'custom',
    label: 'Start from scratch',
    description: 'An empty prompt you write yourself.',
    systemPrompt: '',
    welcome: 'Hi! Ask me anything about this site.',
    suggested: [],
  },
];

export function botTemplate(id: string): BotTemplateDefinition {
  return (
    BOT_TEMPLATE_DEFINITIONS.find((template) => template.id === id) ??
    BOT_TEMPLATE_DEFINITIONS[BOT_TEMPLATE_DEFINITIONS.length - 1]!
  );
}
