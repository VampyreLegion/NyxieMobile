/*
 * Canonical QuickJS JIT helper ABI.
 *
 * This file is deliberately an X-macro data source.  Helper IDs, the runtime
 * table, public C declarations, native metadata, generated Rust metadata, and
 * Cranelift signatures all derive from QJSJIT_HELPER_LIST.  Entries are
 * append-only and POLL remains ID zero for ABI 1.0 compatibility.
 *
 * Value ownership entries are in logical value-argument order.  OWNED denotes
 * an output slot, BORROWED remains owned by its frame slot, and CONSUMED is set
 * to JS_UNDEFINED by the adapter on both success and language exception.
 * Helper ownership is deliberately independent of bytecode stack effects:
 * lowering performs opcode-specific moves and FREE calls explicitly, in
 * QuickJS interpreter order, instead of hiding pops in a reusable helper.
 */
#ifndef QUICKJS_JIT_HELPERS_H
#define QUICKJS_JIT_HELPERS_H

#define QJSJIT_HELPER_ABI_VERSION 1u
#define QJSJIT_HELPER_MAX_ABI_TYPES 8u
#define QJSJIT_HELPER_MAX_VALUES 4u

typedef int32_t JSJitHelperStatus;
enum {
    JS_JIT_HELPER_OK = 0,
    JS_JIT_HELPER_GUARD_MISS = 1,
    JS_JIT_HELPER_MATERIALIZED = 2,
    JS_JIT_HELPER_EXCEPTION = -1,
};

typedef enum JSJitOwnerSourceKind {
    JS_JIT_OWNER_SOURCE_ARGUMENT = 0,
    JS_JIT_OWNER_SOURCE_LOCAL = 1,
    JS_JIT_OWNER_SOURCE_OWNED_STACK = 2,
} JSJitOwnerSourceKind;

typedef enum JSJitHelperABIType {
    JS_JIT_HELPER_ABI_NONE = 0,
    JS_JIT_HELPER_ABI_STATUS = 1,
    JS_JIT_HELPER_ABI_FRAME = 2,
    JS_JIT_HELPER_ABI_U32 = 3,
} JSJitHelperABIType;

typedef enum JSJitHelperOwnership {
    JS_JIT_HELPER_NONE = 0,
    JS_JIT_HELPER_BORROWED = 1,
    JS_JIT_HELPER_CONSUMED = 2,
    JS_JIT_HELPER_OWNED = 3,
} JSJitHelperOwnership;

enum {
    JS_JIT_HELPER_THROWING = 1u << 0,
    JS_JIT_HELPER_ALLOCATING = 1u << 1,
    JS_JIT_HELPER_REENTRANT = 1u << 2,
    JS_JIT_HELPER_FINALIZING = 1u << 3,
};

typedef enum JSJitCompareOp {
    JS_JIT_COMPARE_LT = 0,
    JS_JIT_COMPARE_LTE = 1,
    JS_JIT_COMPARE_GT = 2,
    JS_JIT_COMPARE_GTE = 3,
    JS_JIT_COMPARE_EQ = 4,
    JS_JIT_COMPARE_NEQ = 5,
    JS_JIT_COMPARE_STRICT_EQ = 6,
    JS_JIT_COMPARE_STRICT_NEQ = 7,
} JSJitCompareOp;

/* Closure-variable access modes (ABI 1.25). GET_VAR_REF accepts PLAIN and
 * CHECK; PUT_VAR_REF accepts all three. They mirror OP_get_var_ref*,
 * OP_put_var_ref*, including the exact TDZ ReferenceError. For PUT_VAR_REF the
 * MAP_OUT_IN_OP slots are (value, closure index, mode) and the value slot is
 * consumed on success and on language exception. */
typedef enum JSJitVarRefMode {
    JS_JIT_VAR_REF_PLAIN = 0,
    JS_JIT_VAR_REF_CHECK = 1,
    JS_JIT_VAR_REF_CHECK_INIT = 2,
} JSJitVarRefMode;

/* id, table field, C adapter, signature, value arity, four ownership entries,
 * output ownership, behavioral flags */
#define QJSJIT_HELPER_LIST(X)                                                \
    X(POLL, interrupt_poll, JS_JitHelperPoll, FRAME, 0, NONE, NONE, NONE,    \
      NONE, NONE, THROWING | REENTRANT)                                      \
    X(DUP, dup, JS_JitHelperDup, MAP_OUT_IN, 2, OWNED, BORROWED, NONE, NONE, \
      OWNED, 0)                                                              \
    X(FREE, free, JS_JitHelperFree, MAP_IN, 1, CONSUMED, NONE, NONE, NONE,   \
      NONE, REENTRANT | FINALIZING)                                          \
    X(RESOLVE_CONST, resolve_const, JS_JitHelperResolveConst,                \
      MAP_OUT_INDEX, 1, OWNED, NONE, NONE, NONE, OWNED, 0)                  \
    X(TO_NUMERIC, to_numeric, JS_JitHelperToNumeric, MAP_OUT_IN, 2, OWNED,   \
      CONSUMED, NONE, NONE, OWNED,                                           \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                        \
    X(TO_BOOL, to_bool, JS_JitHelperToBool, MAP_OUT_IN, 2, OWNED, CONSUMED, \
      NONE, NONE, OWNED, REENTRANT | FINALIZING)                             \
    X(ADD_SLOW, add_slow, JS_JitHelperAddSlow, MAP_OUT_TWO, 3, OWNED,       \
      CONSUMED, CONSUMED, NONE, OWNED,                                       \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                        \
    X(COMPARE_SLOW, compare_slow, JS_JitHelperCompareSlow, MAP_OUT_TWO_OP,   \
      3, OWNED, CONSUMED, CONSUMED, NONE, OWNED,                             \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                        \
    X(GET_PROPERTY, get_property, JS_JitHelperGetProperty,                  \
      MAP_OUT_OBJECT_ATOM, 2, OWNED, BORROWED, NONE, NONE, OWNED,           \
      THROWING | ALLOCATING | REENTRANT)                                     \
    X(SET_PROPERTY, set_property, JS_JitHelperSetProperty,                   \
      MAP_OBJECT_ATOM_VALUE, 2, BORROWED, CONSUMED, NONE, NONE, NONE,        \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                        \
    X(CALL, call, JS_JitHelperCall, MAP_CALL, 4, OWNED, BORROWED, BORROWED, \
      BORROWED, OWNED, THROWING | ALLOCATING | REENTRANT)                    \
    X(NEW_ARRAY, new_array, JS_JitHelperNewArray, MAP_OUT, 1, OWNED, NONE,  \
      NONE, NONE, OWNED, THROWING | ALLOCATING | REENTRANT)                  \
    X(NEW_OBJECT, new_object, JS_JitHelperNewObject, MAP_OUT, 1, OWNED,      \
      NONE, NONE, NONE, OWNED, THROWING | ALLOCATING | REENTRANT)            \
    X(SHAPE_GUARD, shape_guard, JS_JitHelperShapeGuard, MAP_SHAPE_GUARD, 1, \
      BORROWED, NONE, NONE, NONE, NONE, 0)                                  \
    X(MATERIALIZE_OWNER, materialize_owner, JS_JitHelperMaterializeOwner,   \
      MAP_MATERIALIZE_OWNER, 1, OWNED, NONE, NONE, NONE, OWNED, 0)          \
    X(GET_ELEMENT, get_element, JS_JitHelperGetElement, MAP_OUT_TWO, 3,     \
      OWNED, CONSUMED, CONSUMED, NONE, OWNED,                              \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                      \
    X(SET_ELEMENT, set_element, JS_JitHelperSetElement, MAP_OUT_TWO, 3,     \
      CONSUMED, CONSUMED, CONSUMED, NONE, NONE,                            \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                      \
    X(TO_PROPKEY, to_propkey, JS_JitHelperToPropKey, MAP_OUT_IN, 2, OWNED, \
      CONSUMED, NONE, NONE, OWNED,                                         \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                       \
    X(GET_GLOBAL, get_global, JS_JitHelperGetGlobal, MAP_OUT_INDEX, 1, OWNED, \
      NONE, NONE, NONE, OWNED, THROWING | ALLOCATING | REENTRANT)             \
    X(CALL_CONSTRUCTOR, call_constructor, JS_JitHelperCallConstructor,       \
      MAP_CALL, 4, OWNED, BORROWED, BORROWED, BORROWED, OWNED,               \
      THROWING | ALLOCATING | REENTRANT)                                      \
    X(REGEXP, regexp, JS_JitHelperRegexp, MAP_OUT_TWO, 3, OWNED, CONSUMED,  \
      CONSUMED, NONE, OWNED,                                                 \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                       \
    X(ATOM_VALUE, atom_value, JS_JitHelperAtomValue, MAP_OUT_INDEX, 1,      \
      OWNED, NONE, NONE, NONE, OWNED,                                       \
      THROWING | ALLOCATING | REENTRANT)                                    \
    X(BINARY_ARITH_SLOW, binary_arith_slow, JS_JitHelperBinaryArithSlow,   \
      MAP_OUT_TWO_OP, 3, OWNED, CONSUMED, CONSUMED, NONE, OWNED,            \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                       \
    X(UNARY_ARITH_SLOW, unary_arith_slow, JS_JitHelperUnaryArithSlow,      \
      MAP_OUT_IN_OP, 2, OWNED, CONSUMED, NONE, NONE, OWNED,                 \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                       \
    X(FCLOSURE, fclosure, JS_JitHelperFClosure, MAP_OUT_INDEX, 1, OWNED,    \
      NONE, NONE, NONE, OWNED, THROWING | ALLOCATING | REENTRANT)           \
    X(GET_VAR_REF, get_var_ref, JS_JitHelperGetVarRef, MAP_OUT_IN_OP, 1,   \
      OWNED, NONE, NONE, NONE, OWNED, THROWING | ALLOCATING | REENTRANT)    \
    X(PUT_VAR_REF, put_var_ref, JS_JitHelperPutVarRef, MAP_OUT_IN_OP, 1,   \
      CONSUMED, NONE, NONE, NONE, NONE,                                     \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                       \
    X(CLOSE_LOC, close_loc, JS_JitHelperCloseLoc, MAP_IN, 0, NONE, NONE,    \
      NONE, NONE, NONE, 0)                                                  \
    X(SET_NAME, set_name, JS_JitHelperSetName, MAP_OUT_INDEX, 1, BORROWED,  \
      NONE, NONE, NONE, NONE, THROWING | ALLOCATING | REENTRANT)            \
    X(GENERIC_OP, generic_op, JS_JitHelperGenericOp, MAP_OUT_TWO_OP, 3,    \
      OWNED, CONSUMED, CONSUMED, NONE, OWNED,                               \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)                       \
    X(ITERATOR_OP, iterator_op, JS_JitHelperIteratorOp, MAP_OUT_TWO_OP, 0, \
      NONE, NONE, NONE, NONE, NONE,                                         \
      THROWING | ALLOCATING | REENTRANT | FINALIZING)

typedef enum JSJitHelperId {
#define QJSJIT_HELPER_ID(id, field, c_name, signature, value_arity, own0,    \
                         own1, own2, own3, output, flags)                    \
    JS_JIT_HELPER_##id,
    QJSJIT_HELPER_LIST(QJSJIT_HELPER_ID)
#undef QJSJIT_HELPER_ID
    JS_JIT_HELPER_COUNT,
} JSJitHelperId;

typedef struct JSJitHelperInfo {
    uint16_t id;
    uint8_t abi_type_count;
    uint8_t value_arity;
    uint8_t abi_types[QJSJIT_HELPER_MAX_ABI_TYPES];
    uint8_t value_ownership[QJSJIT_HELPER_MAX_VALUES];
    uint8_t output_ownership;
    uint8_t reserved[3];
    uint32_t flags;
    const char *name;
} JSJitHelperInfo;

#define QJSJIT_DECLARE_FRAME(name)                                           \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame)
#define QJSJIT_DECLARE_MAP_IN(name)                                          \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t input)
#define QJSJIT_DECLARE_MAP_OUT(name)                                         \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t output)
#define QJSJIT_DECLARE_MAP_OUT_IN(name)                                      \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t output, \
                                     uint32_t input)
#define QJSJIT_DECLARE_MAP_OUT_INDEX(name) QJSJIT_DECLARE_MAP_OUT_IN(name)
#define QJSJIT_DECLARE_MAP_OUT_IN_OP(name)                                   \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t output, \
                                     uint32_t input, uint32_t opcode)
#define QJSJIT_DECLARE_MAP_OUT_TWO(name)                                     \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t output, \
                                     uint32_t left, uint32_t right)
#define QJSJIT_DECLARE_MAP_OUT_TWO_OP(name)                                  \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t output, \
                                     uint32_t left, uint32_t right,          \
                                     uint32_t operation)
#define QJSJIT_DECLARE_MAP_OUT_OBJECT_ATOM(name)                             \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t output, \
                                     uint32_t object, uint32_t atom)
#define QJSJIT_DECLARE_MAP_OBJECT_ATOM_VALUE(name)                           \
    JS_EXTERN JSJitHelperStatus name(JSJitExecFrame *frame,                  \
                                     uint32_t stack_map_id, uint32_t object, \
                                     uint32_t atom, uint32_t value)
#define QJSJIT_DECLARE_MAP_CALL(name)                                        \
    JS_EXTERN JSJitHelperStatus name(                                       \
        JSJitExecFrame *frame, uint32_t stack_map_id, uint32_t output,       \
        uint32_t function, uint32_t this_value, uint32_t argv, uint32_t argc)
#define QJSJIT_DECLARE_MAP_SHAPE_GUARD(name)                                 \
    JS_EXTERN JSJitHelperStatus name(                                       \
        JSJitExecFrame *frame, uint32_t stack_map_id, uint32_t object,       \
        uint32_t identity_lo, uint32_t identity_hi,                          \
        uint32_t generation_lo, uint32_t generation_hi)
#define QJSJIT_DECLARE_MAP_MATERIALIZE_OWNER(name)                           \
    JS_EXTERN JSJitHelperStatus name(                                       \
        JSJitExecFrame *frame, uint32_t stack_map_id,                       \
        uint32_t output_stack_index, uint32_t source_kind,                  \
        uint32_t source_index)
#define QJSJIT_DECLARE(id, field, c_name, signature, value_arity, own0, own1, \
                       own2, own3, output, flags)                            \
    QJSJIT_DECLARE_##signature(c_name);
QJSJIT_HELPER_LIST(QJSJIT_DECLARE)
#undef QJSJIT_DECLARE

JS_EXTERN const JSJitHelperInfo *JS_JitGetHelperTable(
    uint32_t *count, uint64_t *fingerprint);

#endif /* QUICKJS_JIT_HELPERS_H */
