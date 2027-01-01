# Draft minutes file

[AI Workflow Toolkit](https://github.com/JSP-IT/ai-workflow-toolkit), an application outside Business Suite, can write draft
minutes with a language model. A file of such a draft can be imported here as one meeting. This document defines the file. An
example is in [`examples/ai-workflow-toolkit-minutes-draft.json`](examples/ai-workflow-toolkit-minutes-draft.json), and the
tests of Meeting Minutes import it.

The transfer goes one way and by hand: a person saves the file, moves it and imports it. The two applications do not connect to
each other, each works without the other, and nothing is sent back.

## Format, version 1

JSON in UTF-8, at most 1 MB.

```json
{
  "format": "business-suite/meeting-minutes-draft",
  "version": 1,
  "source": "ai-workflow-toolkit",
  "exportedAt": "2027-01-15T09:30:00Z",
  "id": "01a2d2ae-24a3-7e3a-a608-aedf9b08b2d4",
  "title": "Production meeting",
  "date": "2027-01-14",
  "summary": "The new packing line was taken into use.",
  "participants": ["Aino Example", "Mikko Example"],
  "topics": [{ "title": "New packing line", "notes": "It handled 1,200 parcels on the first day." }],
  "decisions": ["The evening shift is decided next week."],
  "actions": [{ "title": "Ask for the order numbers", "assignee": "Mikko Example", "dueOn": "2027-01-20" }]
}
```

| Field | Rules |
|---|---|
| `format` | Always `business-suite/meeting-minutes-draft` |
| `version` | The whole number `1` |
| `source` | Always `ai-workflow-toolkit` |
| `exportedAt` | When the file was saved, an RFC 3339 time with an offset |
| `id` | The draft's own id, 1 to 80 letters, digits or the marks `.` `_` `:` `-`. The same in every file of the same draft, and not used for another draft, also not in another installation: a UUID is good. |
| `title` | The title of the meeting, 1 to 200 characters |
| `date` | The day of the meeting, `YYYY-MM-DD`, or `null` when it is not known |
| `summary` | At most 4000 characters; may be empty |
| `participants` | 0 to 100 names of 1 to 120 characters |
| `topics` | 0 to 50 topics: `title` of 1 to 200 characters, and `notes` of at most 8000 characters, which may be empty |
| `decisions` | 0 to 50 texts of 1 to 1000 characters |
| `actions` | 0 to 50 action items: `title` of 1 to 300 characters, `assignee`, a name of at most 120 characters or empty, and `dueOn`, `YYYY-MM-DD` or `null` |

- At least one topic, decision or action item is needed.
- **Texts** have no control characters. Line breaks in the titles and names are read as spaces; the summary, notes and decisions
  keep them.
- **Names** are only texts. The file has no email addresses or user ids, and they would be ignored.
- **Compatibility:** a reader ignores unknown fields, so optional fields can be added to version 1. A change that an old reader
  would misunderstand gets a new `version`. This app refuses a newer version and says so. A missing `date`, `summary`,
  `notes`, `assignee`, `dueOn` or list is read as empty.

## How Meeting Minutes imports it

Editors and administrators, the same people who make meetings by hand, use *Meetings → Import a draft*.

1. **Preview.** The page reads the file and shows all of it in fields. Nothing is saved.
2. **Correction.** The person corrects the texts and clears the box of every topic, decision, action item or participant that
   should be left out. If the file has no date, the person must choose it.
3. **People.** Each name is listed once, with a choice of the people who use the app. If exactly one of them has exactly the same
   name, the page proposes them with their email address, and the person decides. Nobody is connected without that choice. A
   connected person's own name and email address are used, and two names of the same person become one participant.
4. **Confirmation.** The page tells what will be made, and the button makes it, all or nothing.

| In the meeting | From the file |
|---|---|
| Title and date | `title` and `date`, without start and end times |
| General notes | `summary` |
| Agenda and minutes | `topics`: the title and the notes |
| Decisions | `decisions`, not linked to a topic |
| Action items | `actions`, open |
| Participants | `participants`, with the attendance *Invited*: the file does not tell who was present |
| Status | *Planned*. The person changes it to *Held* when the minutes are ready. |

**Nobody gets a message.** The app sends no email. A connected person sees the action items in their own list and, in
Business Suite, gets the same reminders of the deadlines as for action items that were made by hand. Nothing goes to other apps.

**The same draft only once.** The meeting keeps the draft's `id`. When the same draft is opened again, whoever does it and also
from a newer file, the page shows the meeting that was made of it and imports nothing. Deleting the meeting frees the id.
Moving to another installation of the suite keeps it.

The server checks the file and the person's role both in the preview and in the import. A file with anything wrong is refused
as a whole, and the page says in the person's language what is wrong. The endpoints are in the
[API reference](api.md#a-meeting-from-draft-minutes). They need no other system and work in isolated mode too.
