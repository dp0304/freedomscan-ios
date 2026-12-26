#ifndef FS_ORT_H
#define FS_ORT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/*
 * The few functions of ONNX Runtime that this module needs, in a form that Swift can call.
 *
 * Only the implementation includes ONNX Runtime's own header: its framework has no module map, and
 * this file is part of the pod's umbrella header.
 *
 * What can fail returns NULL if it worked, else a message that the caller has to `free`.
 */

#ifdef __cplusplus
extern "C" {
#endif

#pragma clang assume_nonnull begin

/// Element types are numbered as in onnx.proto.
typedef struct {
  int32_t type;
  int32_t rank;
  const int64_t *_Nullable dims;
  void *_Nullable data;
  size_t bytes;
} FsOrtTensor;

/// An input or output of a network.
typedef struct {
  const char *name;
  /// 0: not a tensor.
  int32_t type;
  int32_t rank;
  /// −1 = any size.
  const int64_t *dims;
} FsOrtPort;

typedef struct {
  /// Threads that share the layers of one run.
  int32_t threads;
  /// Keep working memory between runs.
  bool keep_memory;
  /// Give the layers that Core ML knows to Core ML.
  bool core_ml;
} FsOrtOptions;

typedef struct FsOrtSession FsOrtSession;
typedef struct FsOrtRun FsOrtRun;
typedef struct FsOrtValues FsOrtValues;

/// Version of the library that is linked, like "1.28.0".
const char *fs_ort_version(void);

/// Loads a network.
char *_Nullable fs_ort_open(const char *path, FsOrtOptions options, FsOrtSession *_Nullable *_Nonnull out);
/// No run may be using it any more.
void fs_ort_close(FsOrtSession *session);

/// The names and sizes belong to the session.
int32_t fs_ort_input_count(const FsOrtSession *session);
FsOrtPort fs_ort_input(const FsOrtSession *session, int32_t index);
int32_t fs_ort_output_count(const FsOrtSession *session);
FsOrtPort fs_ort_output(const FsOrtSession *session, int32_t index);

/// Stands for all runs of one job.
char *_Nullable fs_ort_job(FsOrtRun *_Nullable *_Nonnull out);
/// Stops the runs of the job between two layers, from any thread; they and all later ones fail.
void fs_ort_job_stop(FsOrtRun *job);
void fs_ort_job_free(FsOrtRun *job);

/// Runs the network. The inputs' memory is used where it lies.
char *_Nullable fs_ort_run(FsOrtSession *session, FsOrtRun *job,
                           int32_t input_count, const char *_Nullable const *_Nonnull input_names, const FsOrtTensor *inputs,
                           int32_t output_count, const char *_Nullable const *_Nonnull output_names,
                           FsOrtValues *_Nullable *_Nonnull out);
/// One output of a run. Its memory belongs to `values`. Type 0: not a tensor.
FsOrtTensor fs_ort_value(const FsOrtValues *values, int32_t index);
void fs_ort_values_free(FsOrtValues *values);

#pragma clang assume_nonnull end

#ifdef __cplusplus
}
#endif

#endif
