#pragma once
/*
 * The firmware version comes from git, not from this file. Don't edit it.
 * version.py (a PlatformIO pre-build script) generates fw_version_gen.h in the
 * build directory:
 *   FW_VERSION  "2026-12-25-1426"  commit date, compared by the firmware update page
 *   FW_RELEASE  "v4.4.10"          the GitHub release (git tag) the build comes from
 */
#if defined(__has_include)
#if __has_include("fw_version_gen.h")
#include "fw_version_gen.h"
#endif
#endif

// Fallbacks if the build did not run version.py
#ifndef FW_VERSION
#define FW_VERSION "unknown"
#endif
#ifndef FW_RELEASE
#define FW_RELEASE "unknown"
#endif
