cmake_minimum_required(VERSION 3.16)
project(kinora_speech LANGUAGES C CXX)

find_package(PkgConfig REQUIRED)
pkg_check_modules(PULSE REQUIRED IMPORTED_TARGET libpulse-simple)

foreach(option IN ITEMS BUILD_SHARED_LIBS WHISPER_BUILD_TESTS WHISPER_BUILD_EXAMPLES
        WHISPER_BUILD_SERVER WHISPER_CURL GGML_RPC GGML_OPENMP GGML_NATIVE GGML_SSE42 GGML_AVX GGML_AVX2
        GGML_BMI2 GGML_FMA GGML_F16C GGML_CUDA GGML_HIP GGML_VULKAN GGML_METAL)
    set(${option} OFF CACHE BOOL "" FORCE)
endforeach()
add_subdirectory("${WHISPER_SOURCE_DIR}" whisper)

add_executable(kinora-speech main.cpp)
target_compile_features(kinora-speech PRIVATE cxx_std_17)
target_link_libraries(kinora-speech PRIVATE whisper PkgConfig::PULSE)
