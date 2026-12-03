#include "whisper.h"
#include <pulse/simple.h>
#include <sys/prctl.h>
#include <unistd.h>

#include <cmath>
#include <csignal>
#include <cstdlib>
#include <iostream>
#include <memory>
#include <string>
#include <vector>

namespace {
constexpr unsigned sample_rate = 16000;
constexpr unsigned capture_seconds = 5;
constexpr unsigned frame_samples = sample_rate / 50;
constexpr unsigned max_transcript_bytes = 1024;
constexpr int capture_failed = 2;
constexpr int recognition_failed = 3;

bool has_audible_input(const std::vector<float> &samples) {
    unsigned voiced_frames = 0;
    for (size_t offset = 0; offset + frame_samples <= samples.size(); offset += frame_samples) {
        double squared_sum = 0;
        for (size_t index = offset; index < offset + frame_samples; ++index) {
            const float sample = samples[index];
            if (!std::isfinite(sample)) {
                return false;
            }
            squared_sum += sample * sample;
        }
        if (squared_sum / frame_samples >= 0.008 * 0.008) {
            ++voiced_frames;
        }
    }
    return voiced_frames >= 3;
}

bool record(const char *socket, std::vector<float> &samples) {
    const std::string server = std::string("unix:") + socket;
    const pa_sample_spec format{PA_SAMPLE_FLOAT32LE, sample_rate, 1};
    const std::unique_ptr<pa_simple, decltype(&pa_simple_free)> capture(
        pa_simple_new(server.c_str(), "Kinora", PA_STREAM_RECORD, nullptr, "Push-to-talk",
                      &format, nullptr, nullptr, nullptr),
        pa_simple_free);
    return capture && pa_simple_read(capture.get(), samples.data(),
                                     samples.size() * sizeof(float), nullptr) == 0;
}
}

int main(int argc, char **argv) {
    if (argc != 4) {
        return recognition_failed;
    }

    // Stop the capture process even if the application exits without its normal cleanup.
    const long parent = std::strtol(argv[3], nullptr, 10);
    if (parent <= 1 || prctl(PR_SET_PDEATHSIG, SIGKILL) != 0 || getppid() != parent) {
        return recognition_failed;
    }

    std::vector<float> samples(sample_rate * capture_seconds);
    if (!record(argv[2], samples)) {
        return capture_failed;
    }
    if (!has_audible_input(samples)) {
        return 0;
    }

    whisper_context_params model_params = whisper_context_default_params();
    model_params.use_gpu = false;
    const std::unique_ptr<whisper_context, decltype(&whisper_free)> context(
        whisper_init_from_file_with_params(argv[1], model_params), whisper_free);
    if (!context) {
        return recognition_failed;
    }

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.language = "en";
    params.n_threads = 4;
    params.no_context = true;
    params.no_timestamps = true;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.max_tokens = 48;
    params.temperature_inc = 0;
    if (whisper_full(context.get(), params, samples.data(), static_cast<int>(samples.size())) != 0) {
        return recognition_failed;
    }

    std::string transcript;
    const int count = whisper_full_n_segments(context.get());
    for (int i = 0; i < count; ++i) {
        if (whisper_full_get_segment_no_speech_prob(context.get(), i) < params.no_speech_thold) {
            transcript += whisper_full_get_segment_text(context.get(), i);
            if (transcript.size() > max_transcript_bytes) {
                return recognition_failed;
            }
        }
    }
    std::cout << transcript;
    return std::cout ? 0 : recognition_failed;
}
