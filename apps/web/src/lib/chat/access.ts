/**
 * Who counts as "the bot's own team" on the public chat endpoint.
 *
 * `/api/v1/chat` is public, and `withPublicBot` resolves the bot with tenancy skipped, so
 * the caller's session says nothing about whether they may see THIS bot's internals. A
 * signed-in user of account A calling with account B's `botId` has a session, but is not a
 * member. Capabilities reserved for the owning team (the retrieval trace, a strictness
 * override) must test membership of the bot's account, never merely "has a session".
 */
export function isBotMember(
  session: { accountId: string } | undefined,
  botAccountId: string,
): boolean {
  return session !== undefined && session.accountId === botAccountId;
}
