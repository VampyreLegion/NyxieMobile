/*
 * Versioned interface between QuickJS and an optional external JIT backend.
 *
 * This header is append-only within one ABI major version. It intentionally
 * exposes no private QuickJS layout.
 */
#ifndef QUICKJS_JIT_H
#define QUICKJS_JIT_H

#include <stddef.h>
#include <stdint.h>

#include "quickjs.h"

#ifdef __cplusplus
extern "C" {
#endif

#define QJSJIT_ABI_MAJOR 1u
#define QJSJIT_ABI_MINOR 25u

/* Frame flags are append-only. Stress collection is a test/debug contract:
 * every helper performs an allocating cycle-GC point before and after its
 * operation while all live values remain in frame-visible slots. */
#define JS_JIT_FUNCTION_STRICT (1U << 0)
#define JS_JIT_FRAME_STRESS_GC (1U << 1)
#define JS_JIT_FRAME_SIDE_PATH_HIT (1U << 2)
/* ABI 1.25: set on an execution granted by entry_fast_grant. No
 * native_enter preceded it, and a DONE exit reports no native_exit. */
#define JS_JIT_FRAME_FAST_ENTRY (1U << 3)

/* Helper slot numbers flatten arguments, locals, and the operand stack, in
 * that order. JS_JIT_SLOT_NONE is accepted only as argv for argc == 0. */
#define JS_JIT_SLOT_NONE 0xFFFFFFFFu /* UINT32_MAX, as a literal bindgen evaluates on MSVC too */

/* Native lowering may need an owned output distinct from every borrowed or
 * consumed opcode input. QuickJS reserves these operand-tail slots in every
 * normal bytecode frame; they are C-visible owners while frame.stack_top
 * includes them and are never roots inferred from stack-map metadata. */
#define JS_JIT_HELPER_SCRATCH_SLOTS 2u

typedef struct JSJitFunctionId {
    uint32_t struct_size;
    uint32_t reserved;
    uint64_t id;
    uint64_t generation;
} JSJitFunctionId;

typedef enum JSJitHotKind {
    JS_JIT_HOT_CALL = 0,
    JS_JIT_HOT_LOOP = 1,
} JSJitHotKind;

/* Stable tokens: never expose QuickJS's private tag encoding to the backend. */
typedef enum JSJitFeedbackType {
    JS_JIT_FEEDBACK_NONE = 0,
    JS_JIT_FEEDBACK_INT32 = 1,
    JS_JIT_FEEDBACK_FLOAT64 = 2,
    JS_JIT_FEEDBACK_BOOL = 3,
    JS_JIT_FEEDBACK_NULL = 4,
    JS_JIT_FEEDBACK_UNDEFINED = 5,
    JS_JIT_FEEDBACK_STRING = 6,
    JS_JIT_FEEDBACK_OBJECT = 7,
} JSJitFeedbackType;

typedef struct JSJitHotEvent {
    uint32_t struct_size;
    uint32_t kind;
    JSJitFunctionId function;
    uint32_t pc;
    uint32_t count;
    uint32_t feedback_type;
    uint32_t feedback_slot;
    JSJitFunctionId callee;
} JSJitHotEvent;

typedef enum JSJitValueType {
    JS_JIT_VALUE_NONE = 0, JS_JIT_VALUE_INT32 = 1,
    JS_JIT_VALUE_FLOAT64 = 2, JS_JIT_VALUE_BOOL = 3,
    JS_JIT_VALUE_NULL = 4, JS_JIT_VALUE_UNDEFINED = 5,
    JS_JIT_VALUE_STRING = 6, JS_JIT_VALUE_OBJECT = 7,
    JS_JIT_VALUE_BIGINT = 8, JS_JIT_VALUE_SYMBOL = 9,
} JSJitValueType;

typedef enum JSJitFeedbackKind {
    JS_JIT_FEEDBACK_CALL = 0, JS_JIT_FEEDBACK_RETURN = 1,
    JS_JIT_FEEDBACK_BINARY = 2, JS_JIT_FEEDBACK_CONVERSION = 3,
    JS_JIT_FEEDBACK_BRANCH = 4, JS_JIT_FEEDBACK_PROPERTY = 5,
    JS_JIT_FEEDBACK_ARRAY = 6,
} JSJitFeedbackKind;

/* ARRAY observes the receiver before any property lookup, coercion or store.
 * slot is JSJitArrayMode, type_count is zero, and flags describe the access
 * and observed hazards. These are profiles, never continuing-path guards. */
typedef enum JSJitArrayMode {
    JS_JIT_ARRAY_MODE_GENERIC = 0,
    JS_JIT_ARRAY_MODE_PACKED = 1,
    JS_JIT_ARRAY_MODE_INT32 = 2,
    JS_JIT_ARRAY_MODE_FLOAT64 = 3,
} JSJitArrayMode;

/* Versioned, read-only continuing-path guard for typed-array loads and
 * length reads. effects == 0 promises no allocation, throw, finalization or
 * reentry. Feedback may select a candidate but must never replace this live
 * validation. A miss leaves the metadata payload zeroed. */
#define QJSJIT_ARRAY_API_VERSION 1u
#define JS_JIT_ARRAY_QUERY_LENGTH (1U << 0)

typedef enum JSJitArrayQueryStatus {
    JS_JIT_ARRAY_QUERY_INVALID = -1,
    JS_JIT_ARRAY_QUERY_MISS = 0,
    JS_JIT_ARRAY_QUERY_OK = 1,
} JSJitArrayQueryStatus;

typedef struct JSJitArrayMetadata {
    uint32_t struct_size;
    uint32_t mode;
    uint32_t count;
    uint32_t reserved;
    void *data;
} JSJitArrayMetadata;

typedef int JSJitArrayQueryFunc(JSContext *ctx, const JSValue *receiver,
                                uint32_t expected_mode, uint32_t flags,
                                JSJitArrayMetadata *out);

typedef struct JSJitArrayAPI {
    uint32_t struct_size;
    uint32_t version;
    uint32_t effects;
    uint32_t reserved;
    JSJitArrayQueryFunc *query;
} JSJitArrayAPI;

JS_EXTERN const JSJitArrayAPI *JS_JitGetArrayAPI(uint32_t version);

/* Versioned allocation and array-method fast paths (ABI 1.25). Every entry
 * either completes the exact interpreter effect or misses with no observable
 * effect; it never throws, calls user code or reenters the VM. `literal` may
 * run the same allocation-triggered cycle collection as OP_object (C
 * finalizers only) and allocates without throwing. `retain_shape` keeps a
 * literal's final hashed shape in the bounded per-context JIT shape cache.
 * The array entries only duplicate references and, for push, may grow the
 * element buffer without throwing. Inputs are borrowed; a hit returns an owned
 * value in `out`, a miss leaves `out` undefined. */
#define QJSJIT_OBJECT_API_VERSION 1u
#define JS_JIT_OBJECT_LITERAL_MAX_FIELDS 16u
#define JS_JIT_OBJECT_EFFECT_ALLOCATE (1U << 0)
#define JS_JIT_OBJECT_EFFECT_COLLECT (1U << 1)

typedef enum JSJitObjectStatus {
    JS_JIT_OBJECT_INVALID = -1,
    JS_JIT_OBJECT_MISS = 0,
    JS_JIT_OBJECT_OK = 1,
} JSJitObjectStatus;

typedef int JSJitObjectLiteralFunc(JSContext *ctx, const uint32_t *atoms,
                                   const JSValue *values, uint32_t count,
                                   JSValue *out);
typedef int JSJitObjectRetainShapeFunc(JSContext *ctx, const JSValue *object);
typedef int JSJitArrayMethodFunc(JSContext *ctx, const JSValue *receiver,
                                 uint32_t atom, JSValue *out);
typedef int JSJitArrayPushFunc(JSContext *ctx, const JSValue *function,
                               const JSValue *receiver, const JSValue *value,
                               JSValue *out);
typedef int JSJitArrayPushMethodFunc(JSContext *ctx, const JSValue *receiver,
                                     uint32_t atom, const JSValue *value,
                                     JSValue *out);

typedef struct JSJitObjectAPI {
    uint32_t struct_size;
    uint32_t version;
    uint32_t effects;
    uint32_t max_literal_fields;
    JSJitObjectLiteralFunc *literal;
    JSJitObjectRetainShapeFunc *retain_shape;
    JSJitArrayMethodFunc *array_method;
    JSJitArrayPushFunc *array_push;
    JSJitArrayPushMethodFunc *array_push_method;
} JSJitObjectAPI;

JS_EXTERN const JSJitObjectAPI *JS_JitGetObjectAPI(uint32_t version);

/* Versioned continuing-path leaf for `for_of_next` over the built-in Array
 * values iterator. It performs no allocation, throw, finalization or VM
 * reentry. VALUE is returned only when the live iterator is an Array values
 * iterator whose `next` method is the exact built-in, the iterated object is
 * a fast Array and the current index is inside its dense storage; it then
 * advances the iterator index and stores an owned (duplicated) element in
 * *out, exactly as the built-in `next` would. Every other state is a MISS
 * that leaves the iterator and *out untouched so the caller can run the
 * generic interpreter operation. */
#define QJSJIT_ITERATOR_API_VERSION 1u

typedef enum JSJitIteratorQueryStatus {
    JS_JIT_ITERATOR_QUERY_INVALID = -1,
    JS_JIT_ITERATOR_QUERY_MISS = 0,
    JS_JIT_ITERATOR_QUERY_VALUE = 1,
} JSJitIteratorQueryStatus;

typedef int JSJitArrayValuesNextFunc(JSContext *ctx, const JSValue *iterator,
                                     const JSValue *next_method,
                                     JSValue *out);

typedef struct JSJitIteratorAPI {
    uint32_t struct_size;
    uint32_t version;
    uint32_t effects;
    uint32_t reserved;
    JSJitArrayValuesNextFunc *array_values_next;
} JSJitIteratorAPI;

JS_EXTERN const JSJitIteratorAPI *JS_JitGetIteratorAPI(uint32_t version);

#define JS_JIT_FEEDBACK_ARRAY_STORE (1U << 6)
#define JS_JIT_FEEDBACK_ARRAY_LENGTH (1U << 7)
#define JS_JIT_FEEDBACK_ARRAY_EXOTIC (1U << 8)
#define JS_JIT_FEEDBACK_ARRAY_SLOW (1U << 9)
#define JS_JIT_FEEDBACK_ARRAY_RESIZABLE (1U << 10)
#define JS_JIT_FEEDBACK_ARRAY_DETACHED (1U << 11)
#define JS_JIT_FEEDBACK_ARRAY_IMMUTABLE (1U << 12)
#define JS_JIT_FEEDBACK_ARRAY_SHARED (1U << 13)
#define JS_JIT_FEEDBACK_ARRAY_INVALID_BACKING (1U << 14)

#define JS_JIT_FEEDBACK_OVERFLOW (1U << 0)
#define JS_JIT_FEEDBACK_NEGATIVE_ZERO (1U << 1)
#define JS_JIT_FEEDBACK_NAN (1U << 2)
#define JS_JIT_FEEDBACK_BRANCH_TAKEN (1U << 3)
#define JS_JIT_FEEDBACK_CALL_SITE (1U << 4)
#define JS_JIT_FEEDBACK_PROPERTY_STORE (1U << 5)

/* `types` is borrowed only for the duration of record_feedback. Entry CALL
 * stores argc argument types. CALL_SITE stores argc argument types followed
 * by the result type and identifies the target in `callee`. RETURN stores one
 * type, and BINARY stores lhs/rhs/result in that order. */
typedef struct JSJitFeedbackEvent {
    uint32_t struct_size;
    uint32_t kind;
    JSJitFunctionId function;
    JSJitFunctionId callee;
    uint32_t pc;
    uint32_t slot;
    uint32_t type_count;
    uint32_t flags;
    const uint32_t *types;
    uint64_t shape_identity;
    uint64_t shape_generation;
    uint64_t prototype_identity;
    uint64_t prototype_generation;
    uint32_t property_offset;
    uint32_t property_attributes;
} JSJitFeedbackEvent;

typedef enum JSJitOperandFormat {
#define FMT(format) JS_JIT_FMT_##format,
#define DEF(id, size, n_pop, n_push, format)
#define def(id, size, n_pop, n_push, format)
#include "quickjs-opcode.h"
#undef def
#undef DEF
    JS_JIT_FMT_COUNT,
} JSJitOperandFormat;

typedef enum JSJitOpcode {
#define FMT(format)
#define DEF(id, size, n_pop, n_push, format) JS_JIT_OP_##id,
#define def(id, size, n_pop, n_push, format)
#include "quickjs-opcode.h"
#undef def
#undef DEF
    JS_JIT_OPCODE_COUNT,
} JSJitOpcode;

typedef struct JSJitOpcodeInfo {
    uint8_t opcode;
    uint8_t size;
    uint8_t n_pop;
    uint8_t n_push;
    uint8_t format;
    uint8_t reserved[3];
    const char *name;
} JSJitOpcodeInfo;

typedef enum JSJitConstantKind {
    JS_JIT_CONSTANT_IMMEDIATE = 0,
    JS_JIT_CONSTANT_STRING = 1,
    JS_JIT_CONSTANT_BIG_INT = 2,
    JS_JIT_CONSTANT_FUNCTION = 3,
    JS_JIT_CONSTANT_OBJECT = 4,
} JSJitConstantKind;

typedef struct JSJitConstantDescriptor {
    uint32_t index;
    int32_t tag;
    uint32_t kind;
    uint32_t reserved;
    uint64_t payload;
} JSJitConstantDescriptor;

typedef enum JSJitSnapshotStatus {
    JS_JIT_SNAPSHOT_OK = 0,
    JS_JIT_SNAPSHOT_INVALID_ARGUMENT = -1,
    JS_JIT_SNAPSHOT_NOT_BYTECODE = -2,
    JS_JIT_SNAPSHOT_GENERATOR = -3,
    JS_JIT_SNAPSHOT_ASYNC = -4,
    JS_JIT_SNAPSHOT_EVAL = -5,
    JS_JIT_SNAPSHOT_WITH = -6,
    JS_JIT_SNAPSHOT_OUT_OF_MEMORY = -7,
    JS_JIT_SNAPSHOT_TOO_LARGE = -8,
    JS_JIT_SNAPSHOT_INVALID_BYTECODE = -9,
} JSJitSnapshotStatus;

/*
 * The pointed-to arrays and this structure are one allocation. They contain
 * copied scalar data only; JS_JitFreeSnapshot is safe after the source
 * function and runtime have been collected.
 */
typedef struct JSJitFunctionSnapshot {
    uint32_t struct_size;
    uint32_t flags;
    JSJitFunctionId function;
    void *opaque;
    uint64_t source_revision;
    uint64_t opcode_fingerprint;
    const uint8_t *bytecode;
    uint32_t bytecode_len;
    uint16_t arg_count;
    uint16_t local_count;
    uint16_t closure_count;
    uint16_t stack_size;
    const JSJitConstantDescriptor *constants;
    uint32_t constant_count;
    const uint8_t *exception_map;
    uint32_t exception_map_len;
    const uint8_t *source_map;
    uint32_t source_map_len;
} JSJitFunctionSnapshot;

typedef enum JSJitExitKind {
    JS_JIT_EXIT_DONE = 0,
    JS_JIT_EXIT_EXCEPTION = 1,
    JS_JIT_EXIT_INTERRUPT = 2,
    JS_JIT_EXIT_DEOPT = 3,
    JS_JIT_EXIT_RETRY_INTERPRETER = 4,
} JSJitExitKind;

typedef struct JSJitExecFrame JSJitExecFrame;

#include "quickjs-jit-helpers.h"

/*
 * Runtime helpers are reached through this frame-owned, versioned table so
 * generated code never embeds process addresses. POLL remains the v1.0
 * prefix and helper ID zero; every later helper is an append-only v1.1 tail.
 */
#define QJSJIT_RUNTIME_API_MAJOR 1u
#define QJSJIT_RUNTIME_API_MINOR 10u

#define QJSJIT_RUNTIME_FIELD_FRAME(field)                                   \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame)
#define QJSJIT_RUNTIME_FIELD_MAP_IN(field)                                  \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t input)
#define QJSJIT_RUNTIME_FIELD_MAP_OUT(field)                                 \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t output)
#define QJSJIT_RUNTIME_FIELD_MAP_OUT_IN(field)                              \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t output,      \
                               uint32_t input)
#define QJSJIT_RUNTIME_FIELD_MAP_OUT_INDEX(field)                           \
    QJSJIT_RUNTIME_FIELD_MAP_OUT_IN(field)
#define QJSJIT_RUNTIME_FIELD_MAP_OUT_IN_OP(field)                           \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t output,      \
                               uint32_t input, uint32_t opcode)
#define QJSJIT_RUNTIME_FIELD_MAP_OUT_TWO(field)                             \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t output,      \
                               uint32_t left, uint32_t right)
#define QJSJIT_RUNTIME_FIELD_MAP_OUT_TWO_OP(field)                          \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t output,      \
                               uint32_t left, uint32_t right,               \
                               uint32_t operation)
#define QJSJIT_RUNTIME_FIELD_MAP_OUT_OBJECT_ATOM(field)                     \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t output,      \
                               uint32_t object, uint32_t atom)
#define QJSJIT_RUNTIME_FIELD_MAP_OBJECT_ATOM_VALUE(field)                   \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t object,      \
                               uint32_t atom, uint32_t value)
#define QJSJIT_RUNTIME_FIELD_MAP_CALL(field)                                \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t output,      \
                               uint32_t function, uint32_t this_value,      \
                               uint32_t argv, uint32_t argc)
#define QJSJIT_RUNTIME_FIELD_MAP_SHAPE_GUARD(field)                         \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id, uint32_t object,      \
                               uint32_t identity_lo, uint32_t identity_hi,  \
                               uint32_t generation_lo,                      \
                               uint32_t generation_hi)
#define QJSJIT_RUNTIME_FIELD_MAP_MATERIALIZE_OWNER(field)                   \
    JSJitHelperStatus (*field)(JSJitExecFrame *frame,                       \
                               uint32_t stack_map_id,                       \
                               uint32_t output_stack_index,                 \
                               uint32_t source_kind,                        \
                               uint32_t source_index)

typedef struct JSJitRuntimeAPI {
    uint32_t struct_size;
    uint16_t major;
    uint16_t minor;
#define QJSJIT_RUNTIME_FIELD(id, field, c_name, signature, value_arity, own0, \
                             own1, own2, own3, output, flags)                \
    QJSJIT_RUNTIME_FIELD_##signature(field);
    QJSJIT_HELPER_LIST(QJSJIT_RUNTIME_FIELD)
#undef QJSJIT_RUNTIME_FIELD
} JSJitRuntimeAPI;

typedef struct JSJitExit {
    uint32_t kind;
    /* Reserved at the C boundary; a backend trampoline may consume internal identity. */
    uint32_t reserved;
    const uint8_t *resume_pc;
    JSValue *resume_stack_top;
} JSJitExit;

/*
 * An entry is an ordinary native call. It returns one of the exits above;
 * it must never retain frame pointers, unwind across C, or transfer control
 * directly to an interpreter label. DONE transfers ownership of a
 * non-JS_EXCEPTION frame.result and forbids a pending exception. Every other
 * exit requires frame.result to remain JS_UNDEFINED. EXCEPTION requires a
 * pending exception. INTERRUPT permits an optional pending exception and is
 * made uncatchable by QuickJS. DEOPT and RETRY forbid a pending exception;
 * DEOPT supplies an instruction-boundary resume_pc and materialized stack_top.
 * RETRY may not mutate the frame and resumes at the PC/SP at which this
 * particular entry (including OSR) was acquired.
 */
typedef JSJitExit (*JSJitEntryFn)(JSJitExecFrame *frame);

/*
 * A usable handle has non-NULL entry and pin fields. The pin must keep the
 * entry and all of its metadata alive until the matching release_entry call.
 * QuickJS releases it exactly once after the native call and before processing
 * the returned exit, unless the backend opts into entry caching (see vtable).
 * An idle cached handle retains only code/metadata, never frame pointers.
 */
typedef struct JSJitEntryHandle {
    uint32_t struct_size;
    uint32_t reserved;
    JSJitEntryFn entry;
    void *pin;
    uint32_t stack_map_count;
    uint32_t helper_abi_version;
} JSJitEntryHandle;

/*
 * All pointers in an execution frame are borrowed on the runtime thread for
 * the duration of one pinned entry call. They must never enter an owned
 * compilation snapshot or be retained after release_entry.
 */
struct JSJitExecFrame {
    uint32_t struct_size;
    uint32_t flags;
    JSRuntime *rt;
    JSContext *ctx;
    uint64_t function_id;
    uint64_t generation;
    JSValueConst *arg_buf;
    JSValue *var_buf;
    JSValue *stack_base;
    JSValue *stack_top;
    const uint8_t *bytecode_start;
    const uint8_t *pc;
    JSValue result;
    JSJitEntryHandle entry;
    const JSJitRuntimeAPI *runtime_api;
    uint64_t runtime_id;
    uint64_t frame_cookie;
    JSValue *stack_capacity;
};

typedef struct JSJitElementLayout {
    uint32_t struct_size;
    uint32_t object_class_id_offset;
    uint32_t object_flags_offset;
    uint32_t object_fast_array_mask;
    uint32_t object_exotic_mask;
    uint32_t object_union_offset;
    uint32_t array_size_offset;
    uint32_t array_count_offset;
    uint32_t array_data_offset;
    uint32_t typed_array_ptr_offset;
    uint32_t typed_array_buffer_offset;
    uint32_t typed_array_byte_offset_offset;
    uint32_t typed_array_byte_length_offset;
    uint32_t typed_array_track_rab_offset;
    uint32_t array_buffer_data_offset;
    uint32_t array_buffer_byte_length_offset;
    uint32_t array_buffer_max_byte_length_offset;
    uint32_t array_buffer_detached_offset;
    uint32_t array_buffer_immutable_offset;
    uint32_t array_class_id;
    uint32_t int32_array_class_id;
    uint32_t float64_array_class_id;
} JSJitElementLayout;

/* Stable offsets for native shape-token guards. The nonzero token is
   assigned only by feedback and cleared before descriptor mutations. */
typedef struct JSJitPropertyLayout {
    uint32_t struct_size;
    uint32_t object_shape_offset;
    uint32_t object_properties_offset;
    uint32_t shape_generation_offset;
} JSJitPropertyLayout;

typedef struct JSJitABIInfo {
    uint32_t struct_size;
    uint16_t major;
    uint16_t minor;
    uint8_t pointer_width;
    uint8_t little_endian;
    uint16_t value_size;
    uint64_t source_revision;
    uint64_t opcode_fingerprint;
    uint64_t value_layout_fingerprint;
    uint64_t build_feature_flags;
    uint64_t build_fingerprint;
    uint64_t abi_info_layout_fingerprint;
    uint64_t function_id_layout_fingerprint;
    uint64_t hot_event_layout_fingerprint;
    uint64_t function_snapshot_layout_fingerprint;
    uint64_t entry_handle_layout_fingerprint;
    uint64_t backend_vtable_layout_fingerprint;
    uint64_t exec_frame_layout_fingerprint;
    uint64_t exit_layout_fingerprint;
    uint64_t runtime_api_layout_fingerprint;
    uint64_t helper_table_fingerprint;
    uint64_t element_layout_fingerprint;
    JSJitElementLayout element_layout;
    uint64_t property_layout_fingerprint;
    JSJitPropertyLayout property_layout;
} JSJitABIInfo;

typedef struct JSJitHelperCounters {
    uint32_t struct_size;
    uint32_t reserved;
    uint64_t dup_count;
    uint64_t free_count;
} JSJitHelperCounters;

/* ABI 1.25 callback-free native entry. The backend owns the state, which must
 * stay at a fixed address until runtime_detach returns. QuickJS reads epoch
 * and updates the counters only on the runtime thread. */
typedef struct JSJitFastEntryState {
    uint32_t struct_size;
    uint32_t reserved;
    /* Backend-written. Zero disables fast entry. A nonzero value follows the
     * entry_cache_epoch rules: it never repeats and changes before any
     * granted handle becomes inadmissible for another call. */
    uint64_t epoch;
    uint64_t entries;           /* executions without native_enter */
    uint64_t exits;             /* DONE exits without native_exit */
    uint64_t optimized_entries; /* entries granted JS_JIT_FAST_ENTRY_OPTIMIZED */
} JSJitFastEntryState;

#define JS_JIT_FAST_ENTRY_OPTIMIZED (1U << 0)
/* OR-ed into native_exit's exit_kind for a non-DONE exit of a fast
 * execution: that exit has no matching native_enter. */
#define JS_JIT_EXIT_FAST_UNPAIRED 0x80000000u
/* Upper bound on one grant; QuickJS rejects larger budgets. */
#define JS_JIT_FAST_ENTRY_MAX_BUDGET 65536u

typedef struct JSJitFastEntryGrant {
    uint32_t struct_size;
    uint32_t budget; /* following executions that may skip the callbacks */
    uint32_t flags;
    uint32_t reserved;
    JSJitFastEntryState *state;
} JSJitFastEntryGrant;

typedef struct JSJitBackendVTable {
    uint32_t struct_size;
    uint32_t (*record_hot)(void *opaque, const JSJitHotEvent *event);
    void (*submit_snapshot)(void *opaque, JSJitFunctionSnapshot *snapshot);
    /*
     * pc is a bytecode offset. A backend may return a nonempty handle for a
     * nonzero pc only after that OSR point and its full frame state verify.
     */
    JSJitEntryHandle (*acquire_entry)(void *opaque, uint64_t id,
                                      uint64_t generation, uint32_t pc);
    void (*release_entry)(void *opaque, JSJitEntryHandle entry);
    void (*runtime_detach)(void *opaque, JSRuntime *rt);
    void (*function_retire)(void *opaque, uint64_t id, uint64_t generation);
    size_t (*memory_used)(void *opaque);
    void (*native_enter)(void *opaque, uint64_t id, uint64_t generation,
                         uint32_t pc);
    void (*native_exit)(void *opaque, uint64_t id, uint64_t generation,
                        uint32_t pc, uint32_t exit_kind);
    void (*record_feedback)(void *opaque, const JSJitFeedbackEvent *event);
    /* Optional pure query. Zero disables caching. Nonzero epochs must never
     * repeat and must change before any previously acquired handle becomes
     * inadmissible for another call (replacement, demotion, feedback changes).
     * Opting in allows QuickJS to retain one idle pc=0 handle until eviction
     * or detach. Each active call owns its handle exclusively, including during
     * recursion. native_enter/native_exit still run once per execution.
     * The handle and pin must be immutable between executions. */
    uint64_t (*entry_cache_epoch)(void *opaque);
    /* Optional, requires entry_cache_epoch. Called after a DONE exit whose
     * pc=0 handle QuickJS caches. A nonzero budget lets that many following
     * calls of the cached handle (same id, generation and cache epoch) skip
     * call feedback, record_hot, entry_cache_epoch, native_enter and
     * native_exit while grant->state->epoch equals the cached epoch. Such
     * executions carry JS_JIT_FRAME_FAST_ENTRY and are counted in the state;
     * a non-DONE exit still calls native_exit, with JS_JIT_EXIT_FAST_UNPAIRED.
     * Afterwards the next call takes the full callback path again. */
    void (*entry_fast_grant)(void *opaque, uint64_t id, uint64_t generation,
                             JSJitFastEntryGrant *grant);
} JSJitBackendVTable;

enum {
    JS_JIT_BACKEND_OK = 0,
    JS_JIT_BACKEND_INVALID_ARGUMENT = -1,
    JS_JIT_BACKEND_ALREADY_ATTACHED = -2,
    JS_JIT_BACKEND_INVALID_VTABLE = -3,
    JS_JIT_BACKEND_BUSY = -4,
};

int JS_GetJitABIInfo(JSJitABIInfo *out);
uint64_t JS_GetJitRuntimeId(JSRuntime *rt);
int JS_JitGetHelperCounters(JSRuntime *rt, JSJitHelperCounters *counters);
int JS_JitResetHelperCounters(JSRuntime *rt);
typedef struct JSJitTraceEvent {
    uint32_t pc;
    uint8_t opcode;
    uint8_t kind;
    uint8_t helper_id;
    uint8_t reserved;
} JSJitTraceEvent;
#ifdef CONFIG_JIT_TEST_SUPPORT
int JS_JitGetHelperCount(JSRuntime *rt, uint32_t helper_id, uint64_t *count);
int JS_JitSetExecutionTrace(JSRuntime *rt, JSJitTraceEvent *events,
                            uint32_t capacity);
int JS_JitGetExecutionTraceLength(JSRuntime *rt, uint32_t *length,
                                  uint32_t *overflowed);
#endif
int JS_SetJitBackend(JSRuntime *rt, const JSJitBackendVTable *vtable, void *opaque);
int JS_SetJitSuspended(JSRuntime *rt, int suspended);
int JS_IsJitSuspended(JSRuntime *rt);
const JSJitOpcodeInfo *JS_JitGetOpcodeTable(uint32_t *count,
                                            uint64_t *fingerprint);
int JS_JitSnapshotFunction(JSContext *ctx, JSValueConst function,
                           JSJitFunctionSnapshot **out);
void JS_JitFreeSnapshot(JSJitFunctionSnapshot *snapshot);
int JS_JitInvalidateFunction(JSContext *ctx, JSValueConst function);

/* Versioned runtime-thread inline activation API. Enter requires the complete
 * pending CALL stack in caller storage, including its function/receiver owners.
 * CALL_METHOD uses [receiver, function, arguments...], CALL omits receiver.
 * Unsupported call kinds/targets or exhausted quotas return GUARD_MISS without
 * changing caller storage, polling or setting an exception. Invalid state is uncatchable.
 * Enter includes the ordinary call-entry interrupt poll in the caller realm.
 * Recheck speculative target/type/heap assumptions after Enter's reentrant
 * checkpoint and before inline effects; a mismatch resumes the new view at PC0.
 * A rejected interrupt leaves caller PC/SP/operands unchanged and no callee;
 * publish the decoded call continuation as exception PC before unwinding.
 * Every successful Enter must be consumed by Leave or Resume before native exit.
 * Views and their slots stay at stable addresses until consumed. */
#define QJSJIT_INLINE_RECOVERY_VERSION 1u
#define JS_JIT_INLINE_CALL 0u
#define JS_JIT_INLINE_CALL_METHOD 1u
#define JS_JIT_INLINE_RESUME_INSTRUCTION 0u
#define JS_JIT_INLINE_RESUME_EXCEPTION 1u
#define JS_JIT_INLINE_MAX_DEPTH 16u
#define JS_JIT_INLINE_MAX_BYTES (1024u * 1024u)
JS_EXTERN JSJitHelperStatus JS_JitInlineEnter(
    JSJitExecFrame *caller, uint32_t stack_map_id, uint32_t call_pc,
    uint32_t continuation_pc, uint32_t call_kind, uint32_t argc,
    JSJitExecFrame **callee);
/* Leave duplicates the named callee slot before cleanup and transfers the
 * result into the caller's pending CALL range. All other owners are consumed.
 * On success caller PC is its next instruction and stack depth changes by
 * -argc (CALL) or -argc-1 (CALL_METHOD). */
JS_EXTERN JSJitHelperStatus JS_JitInlineLeave(JSJitExecFrame *callee,
                                             uint32_t result_slot);
/* Resume completes every inline ancestor in the interpreter at the exact
 * instruction/exception state. The root physical frame is left at its pending
 * call continuation, with one result owner on success or original call operands
 * on exception. Native code MUST immediately return DEOPT/EXCEPTION respectively
 * using this root PC/SP and an exact post-call map, never a pre-call replay map.
 * No artifact/frame pointers survive the pinned call that performs Resume. */
JS_EXTERN JSJitHelperStatus JS_JitInlineResume(JSJitExecFrame *callee,
    uint32_t resume_pc, uint32_t resume_kind);
/* Nonallocating, nonpolling checkpoint of the currently active root or shadow
 * frame. A valid retired generation (including an inline ancestor) returns
 * GUARD_MISS without exception: resume the exact post-effect instruction, never
 * replay an earlier call. Use after every reentrant/finalizing operation,
 * including Leave on its surviving caller; a consumed callee is not a handle.
 * DUP/FREE alone accept a retired trusted shadow generation to finish ownership
 * moves for an already-successful opcode. Check after this commit plumbing,
 * before another bytecode effect; other helpers and Leave remain strict.
 * Malformed frame identity is an uncatchable invariant exception. */
JS_EXTERN JSJitHelperStatus JS_JitInlineCheck(JSJitExecFrame *frame);
typedef struct JSJitInlineAPI {
    uint32_t struct_size;
    uint32_t version;
    uint32_t max_depth;
    uint32_t max_bytes;
    uint32_t effects; /* conservative JS_JIT_HELPER_* flags for all operations */
    uint32_t reserved;
    JSJitHelperStatus (*enter)(JSJitExecFrame *, uint32_t, uint32_t,
                              uint32_t, uint32_t, uint32_t, JSJitExecFrame **);
    JSJitHelperStatus (*leave)(JSJitExecFrame *, uint32_t);
    JSJitHelperStatus (*resume)(JSJitExecFrame *, uint32_t, uint32_t);
    JSJitHelperStatus (*check)(JSJitExecFrame *);
} JSJitInlineAPI;
/* NULL for an unsupported version. Resolve native call addresses through this
 * table only after validating the main JIT ABI, table size/version and effects. */
JS_EXTERN const JSJitInlineAPI *JS_JitGetInlineAPI(uint32_t version);

/* Tier 1 exception regions (ABI 1.25). These calls take a validated active
 * frame and stack-map id. ThrowValue consumes the named operand-stack slot as
 * the pending exception (OP_throw) and always returns EXCEPTION.
 * CatchException requires a pending exception. It returns OK only after it
 * performed the interpreter's exception prologue for this frame (backtrace at
 * frame->pc), proved the innermost catch offset is catch_slot for handler_pc,
 * released every operand above it and stored the caught value in catch_slot;
 * stack_top is then catch_slot + 1. For an uncatchable exception it returns
 * EXCEPTION with the frame untouched so ordinary unwinding continues. */
JS_EXTERN JSJitHelperStatus JS_JitThrowValue(JSJitExecFrame *frame,
                                             uint32_t stack_map_id,
                                             uint32_t slot);
/* ThrowError raises OP_throw_error's error for atom/type (JS_THROW_* codes)
 * and always returns EXCEPTION. */
JS_EXTERN JSJitHelperStatus JS_JitThrowError(JSJitExecFrame *frame,
                                             uint32_t stack_map_id,
                                             uint32_t atom, uint32_t type);
JS_EXTERN JSJitHelperStatus JS_JitCatchException(JSJitExecFrame *frame,
                                                 uint32_t stack_map_id,
                                                 uint32_t catch_slot,
                                                 uint32_t handler_pc);

#ifdef __cplusplus
}
#endif

#endif /* QUICKJS_JIT_H */
