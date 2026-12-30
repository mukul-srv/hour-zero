// A snapshot contains data only. Never execute a monitored repository's code.
export interface Snapshot {
  provenance?: 'local-manifests' | 'local-manifests-pinned';
  repo: string;
  ref: string;
  revision: string;
  files: Record<string, string>;
  warnings: string[];
}

export interface Component {
  ecosystem: 'npm' | 'PyPI' | 'Maven' | 'Go' | 'OCI';
  name: string;
  version: string;
  path: string;
}

export interface Finding extends Component {
  id: string;
  summary: string;
  fixes: string[];
  firstSeen: string;
}

export interface Inventory {
  components: Component[];
  warnings: string[];
}

export interface Proposal {
  status: 'review' | 'blocked';
  reason: string;
  target?: string;
  patch?: string;
  regression?: string;
  rollback: string;
}

export interface Case extends Finding {
  repo: string;
  ref: string;
  revision: string;
  proposal: Proposal;
  deadline: string;
  key: string;
  review?: { decision: 'approved' | 'rejected'; reviewer: string; at: string };
}

export interface Assessment extends Inventory {
  provenance?: Snapshot['provenance'];
  repo: string;
  ref: string;
  revision: string;
  cases: Case[];
}

export interface Report {
  scope?: string;
  generatedAt: string;
  assessments: Assessment[];
}
