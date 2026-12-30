import '../../models/tournament_model.dart';
import '../events/date_sort.dart';

/// Display value for optional header fields. Never invents a reward or
/// leader: missing values show 'Not set'.
String tournamentFieldOrNotSet(String? value) =>
    (value == null || value.trim().isEmpty) ? 'Not set' : value.trim();

String tournamentStatusLabel(String status) {
  final String s = status.toLowerCase();
  if (s == 'in_progress' || s == 'live' || s == 'active') return 'Live';
  if (s == 'published' || s == 'open' || s == 'upcoming' || s == 'scheduled') {
    return 'Registration Open';
  }
  if (s == 'paused') return 'Paused';
  if (s == 'completed' || s == 'ended' || s == 'archived') {
    return 'Completed';
  }
  if (s == 'cancelled') return 'Cancelled';
  return status.isEmpty ? 'Registration Open' : status;
}

bool isTournamentRegistrationOpen(String status) {
  final String s = status.toLowerCase();
  return s == 'published' || s == 'open' || s == 'upcoming' || s == 'scheduled';
}

bool isTournamentLive(String status) {
  final String s = status.toLowerCase();
  return s == 'in_progress' || s == 'live' || s == 'active';
}

String formatTournamentDate(DateTime? dt) {
  if (dt == null) return 'Date TBA';
  final DateTime local = dt.toLocal();
  const List<String> months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec'
  ];
  final String m = months[local.month - 1];
  final String h = local.hour.toString().padLeft(2, '0');
  final String min = local.minute.toString().padLeft(2, '0');
  return '$m ${local.day}, ${local.year} $h:$min';
}

List<TournamentModel> filteredTournamentsFor({
  required List<TournamentModel> availableTournaments,
  required String directoryFilter,
  required String query,
}) {
  final List<TournamentModel> filtered = availableTournaments.where((t) {
    if (directoryFilter == 'active') {
      final String st = t.status.toLowerCase();
      if (st != 'in_progress' && st != 'open' && st != 'published') {
        return false;
      }
    } else if (directoryFilter == 'completed') {
      final String st = t.status.toLowerCase();
      if (st != 'completed' && st != 'ended' && st != 'archived') {
        return false;
      }
    }
    if (query.isNotEmpty) {
      final bool matchTitle = t.title.toLowerCase().contains(query);
      final bool matchDesc = t.description.toLowerCase().contains(query);
      final bool matchFormat = t.format.toLowerCase().contains(query);
      if (!matchTitle && !matchDesc && !matchFormat) {
        return false;
      }
    }
    return true;
  }).toList();

  bool isHistorical(TournamentModel t) =>
      _isHistoricalTournamentStatus(t.status);

  if (directoryFilter == 'completed') {
    sortByDate<TournamentModel>(
      filtered,
      dateOf: (TournamentModel t) => t.startTime,
      idOf: (TournamentModel t) => t.eventId,
      newestFirst: true,
    );
  } else if (directoryFilter == 'active') {
    sortByDate<TournamentModel>(
      filtered,
      dateOf: (TournamentModel t) => t.startTime,
      idOf: (TournamentModel t) => t.eventId,
    );
  } else {
    sortMixedByDate<TournamentModel>(
      filtered,
      dateOf: (TournamentModel t) => t.startTime,
      isPast: isHistorical,
      idOf: (TournamentModel t) => t.eventId,
    );
  }
  return filtered;
}

bool _isHistoricalTournamentStatus(String status) {
  final String st = status.toLowerCase();
  return st == 'completed' || st == 'ended' || st == 'archived';
}

List<TournamentParticipantModel> sortParticipantsForStandings(
    TournamentModel tourney) {
  final String firstPodium = tourney.firstPlace ?? '';
  final String secondPodium = tourney.secondPlace ?? '';
  final String thirdPodium = tourney.thirdPlace ?? '';

  final List<TournamentParticipantModel> sortedParticipants =
      List.of(tourney.participants);
  sortedParticipants.sort((a, b) {
    if (a.finalPlacement > 0 && b.finalPlacement > 0) {
      return a.finalPlacement.compareTo(b.finalPlacement);
    }
    if (a.finalPlacement > 0) return -1;
    if (b.finalPlacement > 0) return 1;

    final aPodiumRank =
        (firstPodium.isNotEmpty && a.display.contains(firstPodium))
            ? 1
            : (secondPodium.isNotEmpty && a.display.contains(secondPodium))
                ? 2
                : (thirdPodium.isNotEmpty && a.display.contains(thirdPodium))
                    ? 3
                    : 99;
    final bPodiumRank =
        (firstPodium.isNotEmpty && b.display.contains(firstPodium))
            ? 1
            : (secondPodium.isNotEmpty && b.display.contains(secondPodium))
                ? 2
                : (thirdPodium.isNotEmpty && b.display.contains(thirdPodium))
                    ? 3
                    : 99;
    if (aPodiumRank != bPodiumRank) return aPodiumRank.compareTo(bPodiumRank);

    if (a.wins != b.wins) return b.wins.compareTo(a.wins);
    return a.losses.compareTo(b.losses);
  });
  return sortedParticipants;
}

const Set<String> _unavailableStatuses = <String>{
  'declined',
  'tentative',
  'waitlist',
  'pending',
  'absent',
  'cancelled',
};

bool isParticipantUnavailable(TournamentParticipantModel p) {
  return _unavailableStatuses.contains(p.status.toLowerCase());
}

String unavailableReasonFor(String status) {
  switch (status.toLowerCase()) {
    case 'declined':
      return 'Declined the invitation';
    case 'tentative':
      return 'Has not confirmed a role yet';
    case 'waitlist':
      return 'Waiting for a free spot';
    case 'pending':
      return 'Check-in not finished';
    case 'absent':
      return 'Checked in after the deadline';
    case 'cancelled':
      return 'Withdrew before the first match';
    default:
      return 'Not competing right now';
  }
}

List<TournamentParticipantModel> rankedParticipantsFor(
    TournamentModel tourney) {
  return sortParticipantsForStandings(tourney)
      .where((p) => !isParticipantUnavailable(p))
      .toList();
}

List<TournamentParticipantModel> unavailableParticipantsFor(
    TournamentModel tourney) {
  return sortParticipantsForStandings(tourney)
      .where(isParticipantUnavailable)
      .toList();
}

/// Matches that only decide 3rd place and below come from the server as round
/// 0. They get a round of their own here, after the bracket, because 0 also
/// stands for "all rounds" in the filter.
const int kPlacementRound = 1 << 20;

int displayRoundFor(TournamentMatchModel match) =>
    match.isPlacement ? kPlacementRound : match.round;

int maxRoundFor(TournamentModel tourney) {
  int highest = 1;
  for (final TournamentMatchModel match in tourney.matches) {
    if (!match.isPlacement && match.round > highest) highest = match.round;
  }
  return highest;
}

/// The name of a round. A round is only called the final when a single match
/// is left in it: earlier the bracket can still grow.
String roundLabelFor(TournamentModel tourney, int round) {
  if (round == kPlacementRound) return 'Placement';
  final int maxRound = maxRoundFor(tourney);
  int matchesIn(int wanted) => tourney.matches
      .where((TournamentMatchModel m) =>
          !m.isPlacement && !m.isConsolation && !m.isBye && m.round == wanted)
      .length;
  final bool finalReached =
      matchesIn(maxRound) == 1 || tourney.status.toLowerCase() == 'completed';
  if (finalReached) {
    if (round == maxRound) return 'Grand Final';
    if (round == maxRound - 1 && matchesIn(round) <= 4) return 'Semi-final';
    if (round == maxRound - 2 && matchesIn(round) <= 8) return 'Quarter-final';
  }
  return 'Round $round';
}

int furthestRoundFor(
    TournamentModel tourney, TournamentParticipantModel participant) {
  int furthest = 0;
  for (final TournamentMatchModel match in tourney.matches) {
    final bool plays = match.players.any(
        (p) => p.matches(participant.userId) || p.matches(participant.uid));
    if (plays && !match.isPlacement && match.round > furthest) {
      furthest = match.round;
    }
  }
  if (furthest == 0) {
    return participant.finalPlacement > 0 ? maxRoundFor(tourney) : 0;
  }
  return furthest;
}

List<TournamentMatchModel> matchesForParticipant(
    TournamentModel tourney, TournamentParticipantModel participant) {
  final List<TournamentMatchModel> list = tourney.matches
      .where((m) => m.players.any(
          (p) => p.matches(participant.userId) || p.matches(participant.uid)))
      .toList();
  list.sort((a, b) =>
      displayRoundFor(a) == displayRoundFor(b)
          ? a.number.compareTo(b.number)
          : displayRoundFor(a).compareTo(displayRoundFor(b)));
  return list;
}

bool participantWonMatch(
    TournamentMatchModel match, TournamentParticipantModel participant) {
  final TournamentPlayerModel? winner = match.winner;
  if (winner == null) return false;
  return winner.matches(participant.userId) || winner.matches(participant.uid);
}

int winPercentFor(TournamentParticipantModel p) {
  final int total = p.wins + p.losses;
  if (total == 0) return 0;
  return ((p.wins / total) * 100).round();
}

/// Match pages stay hidden until the start time passes or a result exists.
bool tournamentHasStarted(TournamentModel t) =>
    t.status.toLowerCase() == 'completed' ||
    (t.startTime != null && !t.startTime!.isAfter(DateTime.now())) ||
    t.matches.any((m) => m.status == 'completed');
