import WebSocket from 'ws';
import { testConfig } from '@alkemio/tests-lib';

/**
 * A cookie-authenticated GraphQL subscription (protocol `graphql-transport-ws` on the GraphQL endpoint): the socket
 * presents the session cookie on its upgrade. Phoenix has no room subscription (rooms are Matrix); the subscription
 * every signed-in member has is `notificationsUnreadCount`, which pushes the member's unread total whenever their
 * inbox changes.
 */
export type LiveSubscription = {
  /** Every value pushed on the subscription, in order. */
  pushes: number[];
  /** Operation errors and completions the server sent. */
  errors: string[];
  /** The socket's close code, once it has closed. */
  closeCode: () => number | undefined;
  dispose: () => void;
};

const UNREAD = 'subscription { notificationsUnreadCount }';

export const subscribeToUnreadCount = async (cookieHeader: string): Promise<LiveSubscription> => {
  const endpoint = new URL(testConfig.graphqlUrl);
  const socket = new WebSocket(testConfig.graphqlUrl.replace(/^http/, 'ws'), 'graphql-transport-ws', {
    headers: { cookie: cookieHeader, origin: endpoint.origin },
  });
  const pushes: number[] = [];
  const errors: string[] = [];
  let closed: number | undefined;
  socket.on('close', code => {
    closed = code;
  });
  await new Promise<void>((resolve, reject) => {
    socket.on('error', () => reject(new Error('second-factor: the subscription socket failed')));
    socket.on('close', code => reject(new Error(`second-factor: the subscription socket closed before it was acknowledged (${code})`)));
    socket.on('open', () => socket.send(JSON.stringify({ type: 'connection_init', payload: {} })));
    socket.on('message', raw => {
      const message = JSON.parse(String(raw));
      if (message.type === 'connection_ack') {
        socket.send(JSON.stringify({ id: 'unread', type: 'subscribe', payload: { query: UNREAD } }));
        resolve();
      } else if (message.type === 'next') {
        if (message.payload?.errors) errors.push(JSON.stringify(message.payload.errors));
        else pushes.push(message.payload?.data?.notificationsUnreadCount);
      } else if (message.type === 'error' || message.type === 'complete') {
        errors.push(JSON.stringify(message.payload ?? message.type));
      }
    });
  });
  return { pushes, errors, closeCode: () => closed, dispose: () => socket.close() };
};
