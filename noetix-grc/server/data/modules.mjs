// Record modules for Noetix GRC.
//
// Each module is described once here; the store validates records against it,
// the MCP server generates its add/update/list tools from it, and the web UI
// builds its tables and forms from it.
//
// Field types: string, text, enum, int, bool, date (YYYY-MM-DD), list (of strings),
// controls (list of "framework:control" references), ref (id of a record in another module),
// markdown (a long document; left out of list results).
//
// statusField/doneStatuses mark a record as finished; dueField is the date that drives
// overdue flags and the compliance calendar (only while dueStatuses apply, if given).

const SEVERITIES = ['low', 'medium', 'high', 'critical']
const CLASSIFICATIONS = ['public', 'internal', 'confidential', 'restricted']

export const MODULES = {
  assets: {
    label: 'Assets',
    singular: 'asset',
    prefix: 'A',
    description: 'Inventory of information assets, systems and services',
    fields: {
      name: { type: 'string', label: 'Name', required: true },
      type: { type: 'enum', label: 'Type', values: ['application', 'infrastructure', 'data', 'endpoint', 'cloud-service', 'people', 'facility'], default: 'application' },
      owner: { type: 'string', label: 'Owner', default: 'unassigned' },
      classification: { type: 'enum', label: 'Data classification', values: CLASSIFICATIONS, default: 'internal' },
      criticality: { type: 'int', label: 'Criticality (1–3)', min: 1, max: 3, default: 2 },
      location: { type: 'string', label: 'Location / hosting' },
      description: { type: 'text', label: 'Description' },
    },
    columns: ['name', 'type', 'classification', 'criticality', 'owner', 'location'],
  },

  vendors: {
    label: 'Vendors',
    singular: 'vendor',
    prefix: 'V',
    description: 'Third parties, tiered automatically from criticality and data access',
    fields: {
      name: { type: 'string', label: 'Vendor name', required: true },
      service: { type: 'string', label: 'Service provided' },
      criticality: { type: 'int', label: 'Business criticality (1–3)', min: 1, max: 3, required: true },
      data_access: { type: 'enum', label: 'Highest data accessed', values: ['none', 'internal', 'confidential', 'restricted'], required: true },
      certifications: { type: 'list', label: 'Certifications', hint: 'e.g. SOC 2 Type II, ISO 27001' },
      contract_renewal: { type: 'date', label: 'Contract renewal' },
    },
    derived: ['tier', 'review'],
    columns: ['name', 'service', 'tier', 'criticality', 'data_access', 'certifications', 'contract_renewal'],
    dueField: 'contract_renewal',
    dueLabel: 'Contract renewal',
  },

  incidents: {
    label: 'Incidents',
    singular: 'incident',
    prefix: 'INC',
    description: 'Security incidents through the response lifecycle',
    fields: {
      title: { type: 'string', label: 'Title', required: true },
      severity: { type: 'enum', label: 'Severity', values: SEVERITIES, default: 'medium' },
      status: { type: 'enum', label: 'Status', values: ['detected', 'triaged', 'contained', 'eradicated', 'recovered', 'closed'], default: 'detected' },
      category: { type: 'enum', label: 'Category', values: ['phishing', 'malware', 'ransomware', 'data-breach', 'account-compromise', 'ddos', 'insider', 'lost-device', 'other'], default: 'other' },
      detected_on: { type: 'date', label: 'Detected on', default: 'today' },
      owner: { type: 'string', label: 'Incident lead', default: 'unassigned' },
      notifiable: { type: 'bool', label: 'Regulator / data subject notification required', default: false },
      notify_by: { type: 'date', label: 'Notification due', hint: 'e.g. GDPR 72h, NIS2 24h early warning' },
      assets: { type: 'list', label: 'Affected assets' },
      description: { type: 'text', label: 'What happened' },
      lessons_learned: { type: 'text', label: 'Lessons learned' },
    },
    updateOnly: { note: { type: 'text', label: 'Timeline note to append' } },
    derived: ['timeline'],
    statusField: 'status',
    doneStatuses: ['closed'],
    dueField: 'notify_by',
    dueLabel: 'Notification due',
    columns: ['title', 'severity', 'status', 'category', 'detected_on', 'notify_by', 'owner'],
  },

  policies: {
    label: 'Policies',
    singular: 'policy',
    prefix: 'POL',
    description: 'Policy library: policies, standards, procedures and guidelines with their full text, approval, review dates and version history',
    fields: {
      title: { type: 'string', label: 'Title', required: true },
      type: { type: 'enum', label: 'Document type', values: ['policy', 'standard', 'procedure', 'guideline'], default: 'policy' },
      version: { type: 'string', label: 'Version', default: '0.1' },
      owner: { type: 'string', label: 'Owner', default: 'unassigned' },
      status: { type: 'enum', label: 'Status', values: ['draft', 'in_review', 'approved', 'retired'], default: 'draft' },
      approved_on: { type: 'date', label: 'Approved on' },
      review_due: { type: 'date', label: 'Next review due', hint: 'defaults to one year after approval' },
      controls: { type: 'controls', label: 'Mapped controls', hint: 'e.g. iso-27001-2022:5.1, nis2:21.2(a)' },
      body: { type: 'markdown', label: 'Content', hint: 'the full document in Markdown; every change is kept in the version history' },
      document: { type: 'string', label: 'External link or path' },
      source_file: { type: 'string', label: 'Imported from' },
    },
    updateOnly: {
      change_note: { type: 'string', label: 'Change note', hint: 'recorded in the version history when the content changes' },
    },
    statusField: 'status',
    doneStatuses: ['retired'],
    dueField: 'review_due',
    dueLabel: 'Policy review',
    columns: ['title', 'type', 'version', 'status', 'review_due', 'owner'],
  },

  actions: {
    label: 'Actions',
    singular: 'action',
    prefix: 'ACT',
    description: 'Remediation actions (plan of action and milestones)',
    fields: {
      title: { type: 'string', label: 'Action', required: true },
      owner: { type: 'string', label: 'Owner', default: 'unassigned' },
      priority: { type: 'enum', label: 'Priority', values: SEVERITIES, default: 'medium' },
      status: { type: 'enum', label: 'Status', values: ['open', 'in_progress', 'blocked', 'done'], default: 'open' },
      due_date: { type: 'date', label: 'Due date' },
      source_type: { type: 'enum', label: 'Raised from', values: ['risk', 'control', 'finding', 'incident', 'policy', 'vendor', 'other'], default: 'other' },
      source_id: { type: 'string', label: 'Source reference', hint: 'e.g. R-1a2b3c4d or iso-27001-2022:8.8' },
      notes: { type: 'text', label: 'Notes' },
    },
    statusField: 'status',
    doneStatuses: ['done'],
    dueField: 'due_date',
    dueLabel: 'Action due',
    columns: ['title', 'priority', 'status', 'due_date', 'owner', 'source_id'],
  },

  audits: {
    label: 'Audits',
    singular: 'audit',
    prefix: 'AUD',
    description: 'Internal and external audits and assessments',
    fields: {
      name: { type: 'string', label: 'Audit name', required: true },
      type: { type: 'enum', label: 'Type', values: ['internal', 'external', 'certification', 'customer', 'regulatory'], default: 'internal' },
      framework: { type: 'string', label: 'Framework key', hint: 'e.g. iso-27001-2022' },
      auditor: { type: 'string', label: 'Auditor' },
      start_date: { type: 'date', label: 'Start date' },
      end_date: { type: 'date', label: 'End date' },
      status: { type: 'enum', label: 'Status', values: ['planned', 'fieldwork', 'reporting', 'closed'], default: 'planned' },
      scope: { type: 'text', label: 'Scope' },
    },
    statusField: 'status',
    doneStatuses: ['closed'],
    dueStatuses: ['planned'],
    dueField: 'start_date',
    dueLabel: 'Audit starts',
    columns: ['name', 'type', 'framework', 'status', 'start_date', 'end_date', 'auditor'],
  },

  findings: {
    label: 'Findings',
    singular: 'finding',
    prefix: 'F',
    description: 'Audit findings and nonconformities',
    fields: {
      title: { type: 'string', label: 'Finding', required: true },
      audit_id: { type: 'ref', label: 'Audit', module: 'audits' },
      severity: { type: 'enum', label: 'Severity', values: SEVERITIES, default: 'medium' },
      control: { type: 'controls', label: 'Related controls', hint: 'e.g. iso-27001-2022:8.8' },
      status: { type: 'enum', label: 'Status', values: ['open', 'remediating', 'closed', 'risk_accepted'], default: 'open' },
      owner: { type: 'string', label: 'Owner', default: 'unassigned' },
      due_date: { type: 'date', label: 'Due date' },
      recommendation: { type: 'text', label: 'Recommendation' },
    },
    statusField: 'status',
    doneStatuses: ['closed', 'risk_accepted'],
    dueField: 'due_date',
    dueLabel: 'Finding due',
    columns: ['title', 'severity', 'status', 'audit_id', 'due_date', 'owner'],
  },
}
