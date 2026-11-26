import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { gql, QUERIES, type AppConfig, type Health, type Item, type Stats } from './api';
import { SubscriptionClient, type ConnectionState } from './subscriptions';

interface LiveEvent {
  at: string;
  text: string;
}

export default function App({ config }: { config: AppConfig }) {
  const url = config.graphqlHttpUrl;
  const [health, setHealth] = useState<Health | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [wsState, setWsState] = useState<ConnectionState>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const pushEvent = (text: string) =>
    setEvents((prev) => [{ at: new Date().toLocaleTimeString(), text }, ...prev].slice(0, 20));

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [h, i, s] = await Promise.all([
        gql<{ health: Health }>(url, QUERIES.health),
        gql<{ items: Item[] }>(url, QUERIES.items, { limit: 50 }),
        gql<{ stats: Stats }>(url, QUERIES.stats),
      ]);
      setHealth(h.health);
      setItems(i.items);
      setStats(s.stats);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [url]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // GraphQL subscriptions over the API Gateway WebSocket API
  useEffect(() => {
    const c = new SubscriptionClient(config.graphqlWsUrl, setWsState);
    c.subscribe('created', QUERIES.onItemCreated, (data) => {
      const item = data.itemCreated as Item;
      setItems((prev) => (prev.some((p) => p.id === item.id) ? prev : [item, ...prev]));
      pushEvent(`itemCreated -> "${item.name}"`);
    });
    c.subscribe('deleted', QUERIES.onItemDeleted, (data) => {
      const id = data.itemDeleted as string;
      setItems((prev) => prev.filter((p) => p.id !== id));
      pushEvent(`itemDeleted -> ${id.slice(0, 8)}...`);
    });
    return () => c.close();
  }, [config.graphqlWsUrl]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { createItem } = await gql<{ createItem: Item }>(url, QUERIES.createItem, {
        name,
        description: description || null,
      });
      setItems((prev) => (prev.some((p) => p.id === createItem.id) ? prev : [createItem, ...prev]));
      setName('');
      setDescription('');
      const s = await gql<{ stats: Stats }>(url, QUERIES.stats);
      setStats(s.stats);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string) {
    setError(null);
    try {
      await gql(url, QUERIES.deleteItem, { id });
      setItems((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="container">
      <header>
        <h1>GraphQL Serverless Demo</h1>
        <p className="muted">
          React (S3 + CloudFront) → API Gateway → Lambda → private GraphQL on ECS Fargate → RDS PostgreSQL
        </p>
        <p className="muted small">
          stage <code>{config.stage ?? '-'}</code> · build <code>{(config.version ?? 'dev').slice(0, 7)}</code>
        </p>
      </header>

      {error && <div className="error">⚠ {error}</div>}

      <section className="grid">
        <div className="card">
          <h2>Health</h2>
          {health ? (
            <ul className="kv">
              <li><span>Status</span><b className={health.status === 'ok' ? 'ok' : 'bad'}>{health.status}</b></li>
              <li><span>Lambda → RDS</span><b className={health.database === 'ok' ? 'ok' : 'bad'}>{health.database}</b></li>
              <li><span>Lambda → Fargate</span><b className={health.graphqlServer === 'ok' ? 'ok' : 'bad'}>{health.graphqlServer}</b></li>
              <li><span>Function</span><code>{health.lambda}</code></li>
              <li><span>Region</span><code>{health.region}</code></li>
            </ul>
          ) : (
            <p className="muted">Loading…</p>
          )}
          <button className="secondary" onClick={() => void refresh()}>Refresh</button>
        </div>

        <div className="card">
          <h2>Stats <span className="muted small">(from Fargate)</span></h2>
          {stats ? (
            <ul className="kv">
              <li><span>Total items</span><b>{stats.totalItems}</b></li>
              <li><span>Served by task</span><code>{stats.servedBy}</code></li>
            </ul>
          ) : (
            <p className="muted">Loading…</p>
          )}
          <h2>Live subscription</h2>
          <p>
            WebSocket: <b className={wsState === 'open' ? 'ok' : 'bad'}>{wsState}</b>
          </p>
          <ul className="events">
            {events.length === 0 && <li className="muted">Create an item (try a second browser tab) to see events.</li>}
            {events.map((ev, i) => (
              <li key={i}><span className="muted">{ev.at}</span> {ev.text}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="card">
        <h2>Create item <span className="muted small">(mutation → Lambda → Fargate → RDS)</span></h2>
        <form onSubmit={onCreate} className="form">
          <input placeholder="Name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} required />
          <input placeholder="Description (optional)" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
          <button disabled={busy}>{busy ? 'Saving…' : 'Create'}</button>
        </form>
      </section>

      <section className="card">
        <h2>Items <span className="muted small">(query → Lambda → RDS)</span></h2>
        {items.length === 0 ? (
          <p className="muted">No items yet.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Name</th><th>Description</th><th>Created</th><th /></tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id}>
                  <td>{it.name}</td>
                  <td className="muted">{it.description ?? '-'}</td>
                  <td className="small">{new Date(it.createdAt).toLocaleString()}</td>
                  <td><button className="danger" onClick={() => void onDelete(it.id)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
