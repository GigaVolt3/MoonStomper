import '../../models/tournament_model.dart';

// Pure formatting, filtering and standings helpers for the tournament screen.
//
// PRJ-87 slice 10: moved verbatim from tournament_screen.dart.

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
  return availableTournaments.where((t) {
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
}

List<TournamentParticipantModel> sortParticipantsForStandings(
    TournamentModel tourney) {
  final String firstPodium = tourney.firstPlace ?? '';
  final String secondPodium = tourney.secondPlace ?? '';
  final String thirdPodium = tourney.thirdPlace ?? '';

  final List<TournamentParticipantModel> sortedParticipants =
      List.of(tourney.participants);
  sortedParticipants.sort((a, b) {

    if (a.finalPlacement > 0 && b.finalPlacement > 0)
      return a.finalPlacement.compareTo(b.finalPlacement);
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
