#pragma once
/*
 * Pure logic without Arduino dependencies.
 * Used by the firmware and by the native unit tests (pio test -e native).
 */
#include <stdint.h>
#include <stddef.h>
#include <math.h>
#include <ArduinoJson.h>

namespace spa_logic {

/* Next execution time of a repeating command that has just run:
   the first xtime + k*interval that is strictly after 'now'.
   Computed directly, since a loop could run billions of times for old xtimes. */
inline uint64_t nextRunAfter(uint64_t xtime, uint64_t interval, uint64_t now)
{
    if (interval == 0 || xtime > now)
        return xtime;
    return xtime + ((now - xtime) / interval + 1) * interval;
}

/* Execution time of a repeating command loaded from file:
   the first xtime + k*interval that is at or after 'now'. */
inline uint64_t firstRunAtOrAfter(uint64_t xtime, uint64_t interval, uint64_t now)
{
    if (interval == 0 || xtime >= now)
        return xtime;
    return xtime + ((now - xtime + interval - 1) / interval) * interval;
}

/* Estimated hours to heat from current temp to target (all in Celsius).
   Model: du/dt = h - u/R, where u = temp above ambient, h = heating deg/hour
   and R = cooling constant. Solving from u1 (now) to u2 (target) gives
     t = R * ln((h*R - u1) / (h*R - u2))
   which is valid if h*R > u2 (otherwise the target is never reached).
   Returns -2 if already above target, -1 if never reached. */
inline float estHeatingHours(float current_c, int target_c, int ambient_c,
                             float heating_degperhour, float r_cooling)
{
    if (current_c > target_c)
        return -2; // Already
    if (r_cooling <= 0)
        return -1; // Never
    const float u1 = current_c - (float)ambient_c;
    const float u2 = (float)target_c - (float)ambient_c;
    const float hR = heating_degperhour * r_cooling;
    if (hR <= u2)
        return -1; // Never
    const float hours = r_cooling * logf((hR - u1) / (hR - u2));
    return (hours >= 0) ? hours : -1;
}

/* Spike filter for the CIO states: a new combination of states is only
   accepted after it has been seen 'required' more times in a row. */
struct SpikeFilter
{
    uint8_t counter = 0;
    uint8_t prev_states = 0;

    /* 'states' must be built from scratch for each packet. */
    bool accept(uint8_t states, uint8_t required)
    {
        if (states == prev_states)
        {
            if (counter < 255)
                counter++; // saturate, don't wrap to 0
        }
        else
        {
            counter = 0;
            prev_states = states;
        }
        return counter >= required;
    }
};

/* Read an on/off flag that may be sent as true/false, 1/0 or "1"/"0".
   (as<bool>() returns true for ANY string, including "0", which the web UI sends.) */
inline bool jsonFlag(JsonVariantConst v)
{
    if (v.is<bool>())
        return v.as<bool>();
    return v.as<int>() != 0; // numbers, and strings parsed as numbers ("abc" -> 0)
}

/* JsonDocument capacity needed to serialize the command queue
   ({"LEN":n,"CMD":[..],"VALUE":[..],"XTIME":[..],"INTERVAL":[..],"TXT":[..]})
   instead of always allocating 8 KB, which may not be available as one block. */
template <typename Queue>
size_t cmdqJsonCapacity(const Queue &que)
{
    size_t text_len = 0;
    for (const auto &item : que)
        text_len += item.text.length() + 1;
    return JSON_OBJECT_SIZE(6) + 5 * JSON_ARRAY_SIZE(que.size()) + text_len + 128; // 128: keys + margin
}

} // namespace spa_logic
