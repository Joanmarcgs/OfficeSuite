import type { JSONContent } from '@tiptap/core'

// Starting points offered on the start screen. A template is just editor
// content: the new document is a normal, unsaved "Untitled" document.

const h = (level: 1 | 2 | 3, text: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
})
const p = (text = ''): JSONContent => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' })
const bullets = (items: string[]): JSONContent => ({
  type: 'bulletList',
  content: items.map((text) => ({ type: 'listItem', content: [p(text)] })),
})

export interface Template {
  id: string
  name: string
  description: string
  content: JSONContent
}

export const TEMPLATES: Template[] = [
  {
    id: 'letter',
    name: 'Letter',
    description: 'Formal letter',
    content: {
      type: 'doc',
      content: [
        p('Your name'),
        p('Your address'),
        p('City, postal code'),
        p(),
        p('Date'),
        p(),
        p('Recipient name'),
        p('Recipient address'),
        p(),
        p('Dear Sir or Madam,'),
        p(),
        p('Write the body of your letter here.'),
        p(),
        p('Yours faithfully,'),
        p(),
        p('Your name'),
      ],
    },
  },
  {
    id: 'resume',
    name: 'Résumé',
    description: 'One-page CV',
    content: {
      type: 'doc',
      content: [
        h(1, 'Your name'),
        p('email@example.com · +00 000 000 000 · City'),
        h(2, 'Profile'),
        p('Two or three sentences about who you are and what you are looking for.'),
        h(2, 'Experience'),
        h(3, 'Job title — Company'),
        p('Month Year – Month Year'),
        bullets(['What you achieved', 'What you were responsible for']),
        h(2, 'Education'),
        h(3, 'Degree — School'),
        p('Year'),
        h(2, 'Skills'),
        bullets(['Skill one', 'Skill two', 'Skill three']),
      ],
    },
  },
  {
    id: 'report',
    name: 'Report',
    description: 'Title, summary and sections',
    content: {
      type: 'doc',
      content: [
        h(1, 'Report title'),
        p('Author · Date'),
        h(2, 'Summary'),
        p('A short overview of the findings and recommendations.'),
        h(2, 'Introduction'),
        p(),
        h(2, 'Findings'),
        p(),
        h(2, 'Conclusions'),
        p(),
      ],
    },
  },
  {
    id: 'meeting',
    name: 'Meeting notes',
    description: 'Agenda, notes and actions',
    content: {
      type: 'doc',
      content: [
        h(1, 'Meeting notes'),
        p('Date · Attendees'),
        h(2, 'Agenda'),
        bullets(['Topic one', 'Topic two']),
        h(2, 'Notes'),
        p(),
        h(2, 'Decisions'),
        bullets(['']),
        h(2, 'Action items'),
        bullets(['Who — what — by when']),
      ],
    },
  },
]

export function getTemplate(id: string | null): Template | undefined {
  return TEMPLATES.find((t) => t.id === id)
}
