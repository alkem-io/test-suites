import WebSocket from 'ws';
import { resolveActorCookie, testConfig, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Phoenix live updates (WP-LIVE1, phoenix internal/adapter/graphql/schema/subscription.graphql): GraphQL subscriptions
 * over a websocket on the GraphQL endpoint, protocol `graphql-transport-ws`, signed in by the session cookie (a socket
 * without a session is closed with 4401). "Each push is the ordinary read bound to the subscriber; a denied or empty
 * read pushes nothing."
 *
 * One socket carries several subscriptions, registered in the order given.
 */
export type LiveSubscription = { name: string; query: string; variables: Record<string, unknown> };

export type LiveSocket = {
  /** The `data` of every push received on the named subscription, in order. */
  received: (name: string) => any[];
  /** Errors and completions the server sent for the named subscription. */
  refusals: (name: string) => any[];
  close: () => void;
};

export const RESPONSE_CREATED = `subscription ResponseCreated($post: UUID!) {
  responseCreated(post: $post) { id contentKind about { displayName } }
}`;

export const openLive = async (actor: GraphqlActor, subscriptions: LiveSubscription[]): Promise<LiveSocket> => {
  const cookie = await resolveActorCookie(actor);
  const endpoint = new URL(testConfig.graphqlUrl);
  const socket = new WebSocket(testConfig.graphqlUrl.replace(/^http/, 'ws'), 'graphql-transport-ws', {
    headers: { ...(cookie ? { cookie } : {}), origin: endpoint.origin },
  });
  const pushes: Record<string, any[]> = {};
  const refusals: Record<string, any[]> = {};
  for (const s of subscriptions) {
    pushes[s.name] = [];
    refusals[s.name] = [];
  }

  await new Promise<void>((resolve, reject) => {
    socket.on('error', reject);
    socket.on('close', code => reject(new Error(`live socket closed before it was acknowledged (${code})`)));
    socket.on('open', () => socket.send(JSON.stringify({ type: 'connection_init', payload: {} })));
    socket.on('message', raw => {
      const message = JSON.parse(String(raw));
      if (message.type === 'connection_ack') {
        for (const s of subscriptions) {
          socket.send(JSON.stringify({ id: s.name, type: 'subscribe', payload: { query: s.query, variables: s.variables } }));
        }
        resolve();
      } else if (message.type === 'next') {
        if (message.payload?.errors) refusals[message.id]?.push(message.payload.errors);
        else pushes[message.id]?.push(message.payload?.data);
      } else if (message.type === 'error' || message.type === 'complete') {
        refusals[message.id]?.push(message.payload ?? message.type);
      }
    });
  });

  return {
    received: name => pushes[name],
    refusals: name => refusals[name],
    close: () => socket.close(),
  };
};
