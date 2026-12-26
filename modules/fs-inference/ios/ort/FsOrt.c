#include "FsOrt.h"

#include <pthread.h>
#include <stdlib.h>
#include <string.h>

#if __has_include(<onnxruntime/onnxruntime_c_api.h>)
#include <onnxruntime/onnxruntime_c_api.h>
#else
#include <onnxruntime_c_api.h>
#endif

typedef struct {
  char *name;
  int32_t type;
  int32_t rank;
  int64_t *dims;
} Port;

struct FsOrtSession {
  OrtSession *session;
  int32_t input_count, output_count;
  Port *inputs, *outputs;
};

struct FsOrtRun {
  OrtRunOptions *options;
};

struct FsOrtValues {
  int32_t count;
  OrtValue **values;
  FsOrtTensor *tensors;
};

// The library has one environment for the whole process, it is never freed.
static pthread_once_t once = PTHREAD_ONCE_INIT;
static const OrtApi *api;
static OrtEnv *environment;
static OrtMemoryInfo *memory;
static char *broken;

static char *taken(OrtStatus *status) {
  char *text = strdup(api->GetErrorMessage(status));
  api->ReleaseStatus(status);
  return text ? text : strdup("bad allocation");
}

static void start(void) {
  api = OrtGetApiBase()->GetApi(ORT_API_VERSION);
  if (!api) {
    broken = "ONNX Runtime is older than this app expects";
    return;
  }
  OrtStatus *status = api->CreateEnv(ORT_LOGGING_LEVEL_ERROR, "fs-inference", &environment);
  // This build has nothing that could send usage statistics. Should a later one: not from this app.
  if (!status) status = api->DisableTelemetryEvents(environment);
  if (!status) status = api->CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &memory);
  if (status) broken = taken(status);
}

static char *ready(void) {
  pthread_once(&once, start);
  return broken ? strdup(broken) : NULL;
}

const char *fs_ort_version(void) { return OrtGetApiBase()->GetVersionString(); }

// --- Networks --------------------------------------------------------------------------------------

#define TRY(call) if ((status = (call))) goto end

static OrtStatus *port(const OrtSession *session, size_t index, bool input, OrtAllocator *allocator, Port *out) {
  OrtStatus *status = NULL;
  char *name = NULL;
  OrtTypeInfo *info = NULL;
  const OrtTensorTypeAndShapeInfo *tensor = NULL;
  TRY(input ? api->SessionGetInputName(session, index, allocator, &name) : api->SessionGetOutputName(session, index, allocator, &name));
  out->name = strdup(name);
  TRY(input ? api->SessionGetInputTypeInfo(session, index, &info) : api->SessionGetOutputTypeInfo(session, index, &info));
  TRY(api->CastTypeInfoToTensorInfo(info, &tensor));
  if (tensor) {
    ONNXTensorElementDataType type;
    size_t rank;
    TRY(api->GetTensorElementType(tensor, &type));
    TRY(api->GetDimensionsCount(tensor, &rank));
    out->dims = calloc(rank + 1, sizeof(int64_t));
    TRY(api->GetDimensions(tensor, out->dims, rank));
    out->type = (int32_t)type;
    out->rank = (int32_t)rank;
  }
end:
  if (info) api->ReleaseTypeInfo(info);
  // An error while freeing has no consequence.
  if (name) {
    OrtStatus *ignored = api->AllocatorFree(allocator, name);
    if (ignored) api->ReleaseStatus(ignored);
  }
  return status;
}

static OrtStatus *ports(const OrtSession *session, bool input, OrtAllocator *allocator, int32_t *count, Port **out) {
  OrtStatus *status = NULL;
  size_t n = 0;
  TRY(input ? api->SessionGetInputCount(session, &n) : api->SessionGetOutputCount(session, &n));
  *out = calloc(n + 1, sizeof(Port));
  *count = (int32_t)n;
  for (size_t i = 0; i < n; i++) TRY(port(session, i, input, allocator, *out + i));
end:
  return status;
}

static OrtStatus *configure(OrtSessionOptions *o, FsOrtOptions options) {
  OrtStatus *status = NULL;
  TRY(api->SetInterOpNumThreads(o, 1));
  TRY(api->SetSessionExecutionMode(o, ORT_SEQUENTIAL));
  TRY(api->SetSessionGraphOptimizationLevel(o, ORT_ENABLE_ALL));
  TRY(options.keep_memory ? api->EnableCpuMemArena(o) : api->DisableCpuMemArena(o));
  TRY(options.keep_memory ? api->EnableMemPattern(o) : api->DisableMemPattern(o));
  // Threads wait actively for the next layer, which is faster, but not after the run.
  TRY(api->AddSessionConfigEntry(o, "session.force_spinning_stop", "1"));
  TRY(api->SetIntraOpNumThreads(o, options.threads));
  if (options.core_ml) {
    const char *keys[] = {"ModelFormat", "MLComputeUnits"};
    const char *values[] = {"MLProgram", "ALL"};
    TRY(api->SessionOptionsAppendExecutionProvider(o, "CoreML", keys, values, 2));
  }
end:
  return status;
}

char *fs_ort_open(const char *path, FsOrtOptions options, FsOrtSession **out) {
  char *problem = ready();
  if (problem) return problem;
  OrtStatus *status = NULL;
  OrtSessionOptions *o = NULL;
  OrtAllocator *allocator = NULL;
  FsOrtSession *s = calloc(1, sizeof(FsOrtSession));
  TRY(api->CreateSessionOptions(&o));
  TRY(configure(o, options));
  TRY(api->CreateSession(environment, path, o, &s->session));
  TRY(api->GetAllocatorWithDefaultOptions(&allocator));
  TRY(ports(s->session, true, allocator, &s->input_count, &s->inputs));
  TRY(ports(s->session, false, allocator, &s->output_count, &s->outputs));
end:
  if (o) api->ReleaseSessionOptions(o);
  if (status) {
    problem = taken(status);
    fs_ort_close(s);
    return problem;
  }
  *out = s;
  return NULL;
}

static void forget(int32_t count, Port *list) {
  for (int32_t i = 0; i < count; i++) {
    free(list[i].name);
    free(list[i].dims);
  }
  free(list);
}

void fs_ort_close(FsOrtSession *s) {
  if (s->session) api->ReleaseSession(s->session);
  forget(s->input_count, s->inputs);
  forget(s->output_count, s->outputs);
  free(s);
}

static FsOrtPort shown(const Port *p) {
  static const int64_t none = 0;
  return (FsOrtPort){.name = p->name ? p->name : "", .type = p->type, .rank = p->rank, .dims = p->dims ? p->dims : &none};
}

int32_t fs_ort_input_count(const FsOrtSession *s) { return s->input_count; }
FsOrtPort fs_ort_input(const FsOrtSession *s, int32_t i) { return shown(s->inputs + i); }
int32_t fs_ort_output_count(const FsOrtSession *s) { return s->output_count; }
FsOrtPort fs_ort_output(const FsOrtSession *s, int32_t i) { return shown(s->outputs + i); }

// --- Runs ------------------------------------------------------------------------------------------

char *fs_ort_job(FsOrtRun **out) {
  char *problem = ready();
  if (problem) return problem;
  OrtRunOptions *options = NULL;
  OrtStatus *status = api->CreateRunOptions(&options);
  if (status) return taken(status);
  *out = malloc(sizeof(FsOrtRun));
  (*out)->options = options;
  return NULL;
}

void fs_ort_job_stop(FsOrtRun *job) {
  OrtStatus *status = api->RunOptionsSetTerminate(job->options);
  if (status) api->ReleaseStatus(status);
}

void fs_ort_job_free(FsOrtRun *job) {
  api->ReleaseRunOptions(job->options);
  free(job);
}

/// What ONNX Runtime knows about an output. Outputs that are not tensors keep the type 0.
static OrtStatus *look(OrtValue *value, FsOrtTensor *out) {
  OrtStatus *status = NULL;
  OrtTensorTypeAndShapeInfo *info = NULL;
  int is_tensor = 0;
  TRY(api->IsTensor(value, &is_tensor));
  if (!is_tensor) goto end;
  ONNXTensorElementDataType type;
  size_t rank;
  TRY(api->GetTensorTypeAndShape(value, &info));
  TRY(api->GetTensorElementType(info, &type));
  TRY(api->GetDimensionsCount(info, &rank));
  int64_t *dims = calloc(rank + 1, sizeof(int64_t));
  out->dims = dims;
  TRY(api->GetDimensions(info, dims, rank));
  out->rank = (int32_t)rank;
  if (type == ONNX_TENSOR_ELEMENT_DATA_TYPE_STRING) goto end;
  TRY(api->GetTensorMutableData(value, &out->data));
  TRY(api->GetTensorSizeInBytes(value, &out->bytes));
  out->type = (int32_t)type;
end:
  if (info) api->ReleaseTensorTypeAndShapeInfo(info);
  return status;
}

char *fs_ort_run(FsOrtSession *session, FsOrtRun *job, int32_t input_count, const char *const *input_names, const FsOrtTensor *inputs,
                 int32_t output_count, const char *const *output_names, FsOrtValues **out) {
  static char empty[1];
  OrtStatus *status = NULL;
  OrtValue **given = calloc((size_t)input_count + 1, sizeof(OrtValue *));
  FsOrtValues *made = calloc(1, sizeof(FsOrtValues));
  made->count = output_count;
  made->values = calloc((size_t)output_count + 1, sizeof(OrtValue *));
  made->tensors = calloc((size_t)output_count + 1, sizeof(FsOrtTensor));
  for (int32_t i = 0; i < input_count; i++) {
    const FsOrtTensor *t = inputs + i;
    TRY(api->CreateTensorWithDataAsOrtValue(memory, t->data ? t->data : empty, t->bytes, t->dims, (size_t)t->rank, (ONNXTensorElementDataType)t->type, given + i));
  }
  TRY(api->Run(session->session, job->options, input_names, (const OrtValue *const *)given, (size_t)input_count, output_names, (size_t)output_count, made->values));
  for (int32_t i = 0; i < output_count; i++) TRY(look(made->values[i], made->tensors + i));
end:
  for (int32_t i = 0; i < input_count; i++) if (given[i]) api->ReleaseValue(given[i]);
  free(given);
  if (status) {
    char *problem = taken(status);
    fs_ort_values_free(made);
    return problem;
  }
  *out = made;
  return NULL;
}

FsOrtTensor fs_ort_value(const FsOrtValues *values, int32_t index) { return values->tensors[index]; }

void fs_ort_values_free(FsOrtValues *values) {
  for (int32_t i = 0; i < values->count; i++) {
    if (values->values[i]) api->ReleaseValue(values->values[i]);
    free((void *)values->tensors[i].dims);
  }
  free(values->values);
  free(values->tensors);
  free(values);
}
