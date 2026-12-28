import { CHANGELOG, type ChangelogEntry } from '../lib/changelog'
import './ChangelogModal.css'

interface ChangelogModalProps {
  onClose: () => void
}

function formatDate(date: string | null): string {
  if (!date) return 'Date not recorded'
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

interface VersionGroup {
  version: string
  entries: ChangelogEntry[]
}

// CHANGELOG is one flat list ordered newest-build-first, with `version` set
// only on the entry that introduced it — group it here into "Version X.Y"
// sections (each holding every build shipped under that version, newest
// first) purely for display; the flat list is what stays easy to append to.
function groupByVersion(entries: ChangelogEntry[]): VersionGroup[] {
  const groups: VersionGroup[] = []
  let pending: ChangelogEntry[] = []
  for (const entry of entries) {
    pending.push(entry)
    if (entry.version) {
      groups.push({ version: entry.version, entries: pending })
      pending = []
    }
  }
  if (pending.length > 0) {
    // Builds with no version-introducing entry below them yet (shouldn't
    // normally happen once build 1 always sets a version, but fall back to
    // an "Unreleased" bucket rather than silently dropping them).
    groups.push({ version: 'Unreleased', entries: pending })
  }
  return groups
}

export default function ChangelogModal({ onClose }: ChangelogModalProps) {
  const groups = groupByVersion(CHANGELOG)

  return (
    <div className="changelog-overlay" onClick={onClose}>
      <div className="changelog-modal" onClick={(e) => e.stopPropagation()}>
        <div className="changelog-header">
          <h2>Version history</h2>
          <button type="button" className="changelog-close" onClick={onClose} title="Close" aria-label="Close">
            ×
          </button>
        </div>
        <div className="changelog-list">
          {groups.map((group) => (
            <div key={group.version} className="changelog-version-group">
              <h3 className="changelog-version-heading">Version {group.version}</h3>
              {group.entries.map((entry) => (
                <div key={entry.build} className="changelog-entry">
                  <div className="changelog-entry-header">
                    <span className="changelog-build">Build {entry.build}</span>
                    <span className="changelog-date">{formatDate(entry.date)}</span>
                  </div>
                  <ul>
                    {entry.changes.map((change, i) => (
                      <li key={i}>{change}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
