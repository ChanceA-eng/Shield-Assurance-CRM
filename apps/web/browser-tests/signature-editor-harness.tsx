import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_EMAIL_DESIGN, documentFromText, type EmailDocument, type SalesTemplate } from '@crm/shared';
import EmailTextEditor from '../src/components/crm/EmailTextEditor';
import TemplateCanvasEditor from '../src/components/crm/TemplateCanvasEditor';
import { editableSignatureRows } from '../src/components/crm/signature-editor-rows';
import '../src/app/globals.css';

const initial: SalesTemplate = {
  id: 'signature', name: '', category: 'First contact', subject: '', sms_body: '', email_body: '{{agent_name}}',
  email_design: { ...DEFAULT_EMAIL_DESIGN, rows: editableSignatureRows([{ id: 'row', background: '#ffffff', columns: [[{
    id: 'body', type: 'body', color: '#000000', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left',
  }]] }], '{{agent_name}}') }, revision: 0, archived: false, builtin: false,
};

function Harness(): JSX.Element {
  const [document, setDocument] = useState<EmailDocument>(documentFromText('Name'));
  const [template, setTemplate] = useState(initial);
  return <><EmailTextEditor label="Name" value={document} onChange={setDocument} /><pre data-testid="document">{JSON.stringify(document)}</pre>
    <div style={{ height: 700 }}><TemplateCanvasEditor signatureWorkspace template={template} onChange={setTemplate} disabled={false}
      onUpload={() => {}} settings={null} tags={null} channelControl={null} bodyRef={() => {}} onBodySelection={() => {}} /></div>
    <pre data-testid="signature-template">{JSON.stringify(template)}</pre></>;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing test root.');
createRoot(root).render(<Harness />);
