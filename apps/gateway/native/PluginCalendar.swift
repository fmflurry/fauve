import EventKit
import Foundation

// One request per process. Only explicit discovery may trigger a privacy prompt.
private struct Request: Decodable {
  struct Occurrence: Decodable {
    let id: String
    let startMs: Int64
    let modified: Int64
  }
  struct Draft: Decodable {
    let title, location, start, end: String
    let allDay: Bool
  }
  let type: String
  let ids: [String]
  let calendarId, month: String?
  let draft: Draft?
  let occurrence: Occurrence?
}

private enum Failure: String, Error { case access, unavailable, readonly, stale, invalid, failed }

private func send(_ value: Any) throws {
  FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: value))
}

private func wallClock() -> DateFormatter {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.calendar = Calendar(identifier: .gregorian)
  formatter.timeZone = .current
  formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
  formatter.isLenient = false
  return formatter
}

private func date(_ text: String, _ clock: DateFormatter) throws -> Date {
  guard let d = clock.date(from: text), clock.string(from: d) == text else { throw Failure.invalid }
  return d
}

private func describe(_ cal: EKCalendar) -> [String: Any] {
  [
    "id": cal.calendarIdentifier, "name": cal.title, "source": cal.source?.title ?? "",
    "writable": cal.allowsContentModifications, "birthdays": cal.type == .birthday,
  ]
}

private func milliseconds(_ date: Date) -> Int64 {
  Int64((date.timeIntervalSince1970 * 1000).rounded())
}

private func version(_ event: EKEvent) -> Int64 {
  event.lastModifiedDate.map(milliseconds) ?? 0
}

private func participant(_ person: EKParticipant) -> [String: String] {
  let name = person.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  var fields = ["name": name]
  // Some accounts use opaque participant identifiers instead of email addresses.
  if person.url.scheme?.lowercased() == "mailto" {
    let email = person.url.path(percentEncoded: false).trimmingCharacters(in: .whitespacesAndNewlines)
    if !email.isEmpty { fields["email"] = email }
  }
  return fields
}

private func response(_ status: EKParticipantStatus) -> String {
  switch status {
  case .accepted: return "accepted"
  case .declined: return "declined"
  case .tentative: return "tentative"
  case .pending: return "pending"
  case .delegated: return "delegated"
  default: return "unknown"
  }
}

private func meetingDetails(_ event: EKEvent) -> [String: Any] {
  let organizer = event.organizer
  let attendees = (event.attendees ?? []).compactMap { person -> [String: String]? in
    if let organizer, person.url == organizer.url { return nil }
    var fields = participant(person)
    fields["status"] = response(person.participantStatus)
    return fields
  }
  var result: [String: Any] = [
    "notes": event.notes?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
    "attendees": attendees,
  ]
  if let organizer { result["organizer"] = participant(organizer) }
  return result
}

private func handle(_ req: Request, _ store: EKEventStore) throws {
  let calendars = store.calendars(for: .event)
  if req.type == "list" {
    try send(calendars.map(describe))
    return
  }
  let selected = calendars.filter { req.ids.contains($0.calendarIdentifier) }
  guard !selected.isEmpty, selected.count == req.ids.count else { throw Failure.unavailable }
  let clock = wallClock()
  if req.type == "month", let month = req.month {
    let start = try date(month + "-01T00:00", clock)
    guard let end = clock.calendar.date(byAdding: .month, value: 1, to: start) else {
      throw Failure.invalid
    }
    let predicate = store.predicateForEvents(withStart: start, end: end, calendars: selected)
    let events = store.events(matching: predicate).sorted { $0.startDate < $1.startDate }
    let rows = try events.map { event -> [String: Any] in
      guard let id = event.eventIdentifier, let cal = event.calendar else {
        throw Failure.unavailable
      }
      return [
        "id": id, "startMs": milliseconds(event.startDate), "modified": version(event),
        "calendarId": cal.calendarIdentifier, "title": event.title ?? "",
        "location": event.location ?? "",
        "start": clock.string(from: event.startDate), "end": clock.string(from: event.endDate),
        "allDay": event.isAllDay, "recurring": event.hasRecurrenceRules || event.isDetached,
      ]
    }
    try send([
      "calendars": selected.map(describe), "zone": TimeZone.current.identifier, "events": rows,
    ])
    return
  }
  guard let cal = selected.first(where: { $0.calendarIdentifier == req.calendarId }) else {
    throw Failure.unavailable
  }
  guard req.type == "details" || cal.allowsContentModifications else { throw Failure.readonly }
  let event: EKEvent
  if req.type == "create" {
    event = EKEvent(eventStore: store)
    event.calendar = cal
  } else {
    guard let old = req.occurrence else { throw Failure.invalid }
    let start = Date(timeIntervalSince1970: Double(old.startMs) / 1000)
    let predicate = store.predicateForEvents(
      withStart: start.addingTimeInterval(-1),
      end: start.addingTimeInterval(1), calendars: [cal])
    let matches = store.events(matching: predicate).filter {
      $0.eventIdentifier == old.id && milliseconds($0.startDate) == old.startMs
    }
    guard matches.count == 1, let found = matches.first, version(found) == old.modified else {
      throw Failure.stale
    }
    event = found
    if req.type == "details" {
      try send(meetingDetails(event))
      return
    }
    if req.type == "remove" {
      try store.remove(event, span: .thisEvent)
      try send(["ok": true])
      return
    }
    guard req.type == "update" else { throw Failure.invalid }
  }
  guard let draft = req.draft else { throw Failure.invalid }
  let start = try date(draft.start, clock)
  let end = try date(draft.end, clock)
  guard start < end else { throw Failure.invalid }
  event.title = draft.title
  event.location = draft.location
  if req.type == "create" || event.isAllDay != draft.allDay
    || clock.string(from: event.startDate) != draft.start
    || clock.string(from: event.endDate) != draft.end
  {
    event.isAllDay = draft.allDay
    event.startDate = start
    event.endDate = end
  }
  try store.save(event, span: .thisEvent)
  try send(["ok": true])
}

@main
struct PluginCalendar {
  static func main() async {
    do {
      let req = try JSONDecoder().decode(
        Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
      let store = EKEventStore()
      if #available(macOS 14.0, *) {
        if EKEventStore.authorizationStatus(for: .event) == .notDetermined && req.type == "list" {
          _ = try await store.requestFullAccessToEvents()
        }
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
          throw Failure.access
        }
      } else {
        if EKEventStore.authorizationStatus(for: .event) == .notDetermined && req.type == "list" {
          _ = try await store.requestAccess(to: .event)
        }
        guard EKEventStore.authorizationStatus(for: .event) == .authorized else {
          throw Failure.access
        }
      }
      try handle(req, store)
    } catch {
      try? send(["error": ((error as? Failure) ?? .failed).rawValue])
    }
  }
}
