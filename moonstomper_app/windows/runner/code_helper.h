#ifndef RUNNER_CODE_HELPER_H_
#define RUNNER_CODE_HELPER_H_

#include <flutter/binary_messenger.h>

#include <string>
#include <vector>

// Enters redeem codes in Where Winds Meet the way a person would: it looks at
// the screen, clicks and types. It does not read or change the game itself.
//
// The game runs as administrator, and Windows blocks input from normal programs
// to such a window. So the app starts itself a second time as administrator,
// without a window, only for this job. The two talk over a local connection.
//
// The helper can do nothing but enter codes: it takes plain letters and digits,
// and only clicks and types while the game is in front.

// True when this process was started as the helper. It has then finished its work.
bool RunCodeHelperIfAsked(const std::vector<std::string>& arguments);

// The app's side: "gameRunning" and "launch".
void RegisterCodeHelperChannel(flutter::BinaryMessenger* messenger);

#endif  // RUNNER_CODE_HELPER_H_
