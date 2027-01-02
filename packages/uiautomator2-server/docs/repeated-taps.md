# Repeated W3C touch taps

The server uses a shared clock for at least two synchronized taps in one
Actions command. Other sequences use the regular dispatcher. Start with
no pointers down and use only touch sources with the same number of ticks.

Each tap consists of a viewport move with explicit `duration: 0`, primary
button down, a hold pause and up. Omitting the move duration selects the
regular dispatcher. Holds, gaps and the lead-in must last 40–250 ms and
match across tapping fingers at each tick. The lead-in is required only
when some fingers stay down. An empty pause has duration zero or omits
the duration.

## When all fingers tap

Start with the move, without a lead-in. Separate taps with a gap pause
and end on the last up.

## When some fingers stay down

| Stage | Stationary fingers | Tapping fingers |
| --- | --- | --- |
| Setup | Viewport move with explicit `duration: 0`, then down | Two empty pauses |
| Lead-in | Empty pause or matching pause | Lead-in pause |
| Each cycle | One pause per tick | Move, down, hold, up, gap |
| End | Up | Empty pause |

Include the gap even after the last tap. In each cycle, stationary pauses
must be empty on move, down and up ticks. On hold and gap ticks they may
also match the tapping fingers' pause. Timing starts at the first independent
tap in the active window.

## Timing limits

The server targets the requested millisecond offsets. When all fingers lift,
it resolves the next target window during the gap. Android synchronizes windows
before the first finger goes down and after the last finger lifts. To leave
room for this work, the server estimates the cost of a lift from recent
synchronous dispatch times, with 25% headroom. When that cost would leave
less than 40 ms of rest, it starts the lift up to 20 ms earlier. This can
shorten individual holds. With stationary fingers, the advance is also
limited to half the amount by which the hold exceeds the gap, so equal
holds and gaps get no advance. The last tap and stationary lift never
advance.

After synchronous injection of the last finger returns, the server always
waits at least 20 ms before lifting and at least 40 ms after the last lift
before pressing again. After a late press, the scheduler recovers at most
2 ms per tap. If a tick starts more than 20 ms late, later deadlines
shift by that delay. On a slow device these safeguards
can extend the sequence. Android may deliver individual fingers and app
callbacks at different times.
