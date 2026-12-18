import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import ConversationHistory from '../src/components/crm/ConversationHistory';
import MessageComposer from '../src/components/crm/MessageComposer';
import '../src/app/globals.css';

function Harness(): JSX.Element {
  const [body, setBody] = useState('Keep this draft');
  const [subject, setSubject] = useState('Coverage review');
  return <div style={{ display: 'flex', flexDirection: 'column', height: '95dvh', overflow: 'hidden' }}>
    <ConversationHistory revision="fixture">{Array.from({ length: 30 }, (_, index) =>
      <article key={index} data-history-id={index} style={{ height: 80 }} className="rounded border border-cui-border bg-white p-3">Message {index}</article>)}</ConversationHistory>
    <div className="shrink-0 p-3"><MessageComposer defaultCollapsed subject={subject} body={body} onBodyChange={setBody}
      onSubjectChange={setSubject} disabled={false} actions={<button type="button" className="crm-button">Send draft</button>} /></div>
  </div>;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<Harness />);
