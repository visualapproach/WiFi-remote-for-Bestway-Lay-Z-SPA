/*
 * Native unit tests for lib/spa_logic (runs on the PC, not on the ESP8266).
 * Run: pio test -e native
 */
#include <unity.h>
#include <spa_logic.h>
#include <random>
#include <string>
#include <vector>

using namespace spa_logic;

void setUp() {}
void tearDown() {}

/* ---------- command queue: next run time ---------- */

// Reference: the original loops from bwc.cpp
static uint64_t loopNextRunAfter(uint64_t x, uint64_t i, uint64_t now)
{
    while (x <= now) x += i;
    return x;
}
static uint64_t loopFirstRunAtOrAfter(uint64_t x, uint64_t i, uint64_t now)
{
    while (x < now) x += i;
    return x;
}

void test_next_run_matches_original_loop()
{
    std::mt19937_64 rng(1);
    for (int k = 0; k < 200000; k++)
    {
        uint64_t now = 1700000000ULL + rng() % 100000;
        uint64_t x = now - 50000 + rng() % 100000;
        uint64_t i = 1 + rng() % 5000;
        if (rng() % 10 == 0) x = now; // edge: exactly now
        TEST_ASSERT_EQUAL_UINT64(loopNextRunAfter(x, i, now), nextRunAfter(x, i, now));
        TEST_ASSERT_EQUAL_UINT64(loopFirstRunAtOrAfter(x, i, now), firstRunAtOrAfter(x, i, now));
    }
}

void test_next_run_far_past_is_fast_and_correct()
{
    // XTIME 0, INTERVAL 1 made the old loop run ~1.7 billion times
    const uint64_t now = 1766000000ULL;
    TEST_ASSERT_EQUAL_UINT64(now + 1, nextRunAfter(0, 1, now));
    TEST_ASSERT_EQUAL_UINT64(now, firstRunAtOrAfter(0, 1, now));
    TEST_ASSERT_EQUAL_UINT64(1766001600ULL, nextRunAfter(0, 3600, now));
}

void test_next_run_interval_zero_unchanged()
{
    TEST_ASSERT_EQUAL_UINT64(5, nextRunAfter(5, 0, 100));
    TEST_ASSERT_EQUAL_UINT64(5, firstRunAtOrAfter(5, 0, 100));
}

/* ---------- heating time estimate ---------- */

// Reference: numerical integration of du/dt = h - u/R in small steps (double)
static double integrateHours(double cur, double tgt, double amb, double h, double R)
{
    const double dT = 0.0001;
    double hours = 0;
    for (double t = cur; t < tgt; t += dT)
    {
        double net = h - (t + dT / 2 - amb) / R;
        if (net <= 0) return -1;
        hours += dT / net;
    }
    return hours;
}

void test_heating_matches_integration()
{
    std::mt19937 rng(2);
    std::uniform_real_distribution<float> cur(5, 40), R(5, 80), h(0.3f, 3);
    int checked = 0;
    for (int k = 0; k < 400; k++)
    {
        float c = cur(rng), r = R(rng), hh = h(rng);
        int tgt = 20 + rng() % 21, amb = -5 + (int)(rng() % 36);
        float est = estHeatingHours(c, tgt, amb, hh, r);
        if (c > tgt)
        {
            TEST_ASSERT_EQUAL_FLOAT(-2, est);
            continue;
        }
        double ref = integrateHours(c, tgt, amb, hh, r);
        if (ref < 0)
        {
            TEST_ASSERT_EQUAL_FLOAT(-1, est);
            continue;
        }
        if (hh * r - (tgt - amb) < 0.5f) continue; // close to the asymptote: float precision
        TEST_ASSERT_TRUE(est >= 0);
        // within 0.5 % or 1 minute
        TEST_ASSERT_FLOAT_WITHIN((float)(ref * 0.005 + 1.0 / 60), (float)ref, est);
        checked++;
    }
    TEST_ASSERT_TRUE(checked > 100);
}

void test_heating_special_cases()
{
    TEST_ASSERT_EQUAL_FLOAT(-2, estHeatingHours(38.5f, 38, 20, 1.5f, 40));  // already
    TEST_ASSERT_EQUAL_FLOAT(-1, estHeatingHours(30, 40, 0, 1.0f, 30));     // h*R=30 < 40: never
    TEST_ASSERT_EQUAL_FLOAT(-1, estHeatingHours(30, 40, 20, 1.5f, 0));     // invalid R
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0, estHeatingHours(38, 38, 20, 1.5f, 40));
    // No cooling losses at ambient: 1.5 deg/h from ambient for a small step is ~ 1/1.5 h
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 1.0f / 1.5f, estHeatingHours(20, 21, 20, 1.5f, 10000));
}

/* ---------- spike filter ---------- */

static std::string run(SpikeFilter &f, const std::vector<uint8_t> &seq, uint8_t req)
{
    std::string out;
    for (uint8_t s : seq) out += f.accept(s, req) ? 'A' : '-';
    return out;
}

void test_spike_filter_rejects_single_spikes()
{
    // bit1 = power, bit5 = pump. A single packet with the pump bit is a spike.
    SpikeFilter f;
    const uint8_t P = 0b10, PF = 0b100010;
    // The spike is rejected. The filter then remembers the spike, so the first good
    // packet after it is rejected too (harmless: the old states are kept one packet longer).
    TEST_ASSERT_EQUAL_STRING("-AAA--AA", run(f, {P, P, P, P, PF, P, P, P}, 1).c_str());
}

void test_spike_filter_accepts_ones_to_zeros()
{
    // The bug with a static current_states was that bits could never be cleared.
    // Turning the pump off (1 -> 0) must also be filtered, not let through directly.
    SpikeFilter f;
    const uint8_t P = 0b10, PF = 0b100010;
    TEST_ASSERT_EQUAL_STRING("-AA-AA-AA", run(f, {P, P, P, PF, PF, PF, P, P, P}, 1).c_str());
    SpikeFilter g;
    TEST_ASSERT_EQUAL_STRING("---AAA---A", run(g, {PF, PF, PF, PF, PF, PF, P, P, P, P}, 3).c_str());
}

void test_spike_filter_counter_saturates()
{
    SpikeFilter f;
    for (int i = 0; i < 1000; i++) f.accept(7, 1);
    TEST_ASSERT_TRUE(f.accept(7, 1)); // a wrapping counter would reject one packet in 256
    TEST_ASSERT_EQUAL_UINT8(255, f.counter);
}

/* ---------- command queue JSON capacity ---------- */

struct Item
{
    int cmd;
    int64_t val;
    uint64_t xtime, interval;
    std::string text;
};

void test_cmdq_capacity_is_enough()
{
    std::mt19937 rng(3);
    for (size_t n = 0; n <= 40; n++)
    {
        for (int variant = 0; variant < 5; variant++)
        {
            std::vector<Item> q;
            for (size_t i = 0; i < n; i++)
            {
                Item it{(int)(rng() % 30), (int64_t)(rng() % 100000) - 50000,
                        1766000000ULL + rng() % 100000, (uint64_t)(rng() % 86400), ""};
                // variant 0: no texts, otherwise random texts (also duplicates)
                if (variant > 0)
                    it.text = std::string(rng() % (variant * 20), 'a' + (char)(rng() % 3));
                q.push_back(it);
            }
            // Same structure as BWC::_saveCommandQueue / getJSONCommandQueue
            const size_t cap = cmdqJsonCapacity(q);
            DynamicJsonDocument doc(cap);
            doc["LEN"] = q.size();
            for (unsigned int i = 0; i < q.size(); i++)
            {
                doc["CMD"][i] = q[i].cmd;
                doc["VALUE"][i] = q[i].val;
                doc["XTIME"][i] = q[i].xtime;
                doc["INTERVAL"][i] = q[i].interval;
                doc["TXT"][i] = q[i].text;
            }
            char msg[64];
            snprintf(msg, sizeof(msg), "n=%u variant=%d cap=%u used=%u", (unsigned)n, variant,
                     (unsigned)cap, (unsigned)doc.memoryUsage());
            TEST_ASSERT_FALSE_MESSAGE(doc.overflowed(), msg);
            TEST_ASSERT_EQUAL_MESSAGE(q.size(), doc["CMD"].size(), msg);
        }
    }
}

/* ---------- JSON on/off flags ---------- */

void test_json_flag()
{
    StaticJsonDocument<256> doc;
    // The web UI sends hasTempSensor as "0"/"1" (as<bool>() would give true for "0")
    deserializeJson(doc, R"({"s0":"0","s1":"1","n0":0,"n1":1,"f":false,"t":true,"txt":"abc"})");
    TEST_ASSERT_FALSE(jsonFlag(doc["s0"]));
    TEST_ASSERT_TRUE(jsonFlag(doc["s1"]));
    TEST_ASSERT_FALSE(jsonFlag(doc["n0"]));
    TEST_ASSERT_TRUE(jsonFlag(doc["n1"]));
    TEST_ASSERT_FALSE(jsonFlag(doc["f"]));
    TEST_ASSERT_TRUE(jsonFlag(doc["t"]));
    TEST_ASSERT_FALSE(jsonFlag(doc["missing"]));
    TEST_ASSERT_FALSE(jsonFlag(doc["txt"]));
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_next_run_matches_original_loop);
    RUN_TEST(test_next_run_far_past_is_fast_and_correct);
    RUN_TEST(test_next_run_interval_zero_unchanged);
    RUN_TEST(test_heating_matches_integration);
    RUN_TEST(test_heating_special_cases);
    RUN_TEST(test_spike_filter_rejects_single_spikes);
    RUN_TEST(test_spike_filter_accepts_ones_to_zeros);
    RUN_TEST(test_spike_filter_counter_saturates);
    RUN_TEST(test_cmdq_capacity_is_enough);
    RUN_TEST(test_json_flag);
    return UNITY_END();
}
