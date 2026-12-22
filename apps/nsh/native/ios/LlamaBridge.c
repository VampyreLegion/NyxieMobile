/* LlamaBridge.c — thin C bridge over llama.cpp's C API for the Qwen3 local
 * brain (Stage 1: 100% on-device, Nyx Prime off the loop). Links llama.cpp
 * static libs (Metal). One process-wide model; access serialized in Rust. */
#include "llama.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

static struct llama_model * g_model = NULL;
static struct llama_context * g_ctx = NULL;
static char g_err[512] = {0};

static void set_err(const char * m) { snprintf(g_err, sizeof(g_err), "%s", m); }
const char * looi_qwen_last_error(void) { return g_err; }
void looi_qwen_unload(void);

int looi_qwen_available(void) { return 1; }

int looi_qwen_load(const char * path, int n_ctx, int n_gpu_layers) {
    if (g_ctx || g_model) { looi_qwen_unload(); }
    struct llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = n_gpu_layers; /* -1 = all layers to Metal */
    g_model = llama_model_load_from_file(path, mp);
    if (!g_model) { set_err("llama_model_load_from_file failed (path? corrupt? memory?)"); return -1; }
    struct llama_context_params cp = llama_context_default_params();
    cp.n_ctx = (uint32_t)(n_ctx > 0 ? n_ctx : 8192);
    cp.n_seq_max = 1;
    cp.n_threads = 4;
    cp.n_threads_batch = 4;
    g_ctx = llama_init_from_model(g_model, cp);
    if (!g_ctx) { llama_model_free(g_model); g_model = NULL; set_err("llama_init_from_model failed"); return -2; }
    return 0;
}

void looi_qwen_unload(void) {
    if (g_ctx) { llama_free(g_ctx); g_ctx = NULL; }
    if (g_model) { llama_model_free(g_model); g_model = NULL; }
}

int looi_qwen_loaded(void) { return (g_ctx && g_model) ? 1 : 0; }

/* Render chat template, prompt, sample until EOS/max/context pressure,
 * stream text pieces through cb. */
int looi_qwen_chat(const char * const * roles, const char * const * contents, int n_msg,
                   int max_tokens, float temperature,
                   void (*cb)(const char * piece, void * user), void * user) {
    if (!g_model || !g_ctx) { set_err("model not loaded"); return -1; }
    struct llama_chat_message * msgs = calloc((size_t)n_msg, sizeof(struct llama_chat_message));
    if (!msgs) { set_err("OOM msgs"); return -2; }
    for (int i = 0; i < n_msg; i++) { msgs[i].role = roles[i]; msgs[i].content = contents[i]; }
    int tmpl_len = llama_chat_apply_template(g_model, msgs, (size_t)n_msg, true, NULL, 0);
    if (tmpl_len <= 0) { free(msgs); set_err("chat template render failed"); return -3; }
    char * prompt = malloc((size_t)tmpl_len + 1);
    if (!prompt) { free(msgs); set_err("OOM prompt"); return -4; }
    int wrote = llama_chat_apply_template(g_model, msgs, (size_t)n_msg, true, prompt, (size_t)tmpl_len + 1);
    free(msgs);
    if (wrote <= 0) { free(prompt); set_err("chat template render failed (2)"); return -5; }

    const struct llama_vocab * vocab = llama_model_get_vocab(g_model);
    int need = llama_tokenize(vocab, prompt, (int)strlen(prompt), NULL, 0, true, true);
    if (need <= 0) { free(prompt); set_err("tokenize probe failed"); return -6; }
    llama_token * tbuf = malloc(sizeof(llama_token) * (size_t)(need + 8));
    if (!tbuf) { free(prompt); set_err("OOM tokens"); return -7; }
    int n_tok = llama_tokenize(vocab, prompt, (int)strlen(prompt), tbuf, need + 8, /*add_special=*/true, true);
    free(prompt);
    if (n_tok <= 0) { free(tbuf); set_err("tokenize failed"); return -8; }
    /* Belt-and-braces: llama_batch_get_one never injects BOS itself; add it when
     * the vocab wants it and tokenize did not (guarded; no-ops for Qwen BPE). */
    if (llama_vocab_get_add_bos(vocab) && n_tok + 1 < need + 8 && tbuf[0] != llama_vocab_bos(vocab)) {
        memmove(tbuf + 1, tbuf, sizeof(llama_token) * (size_t)n_tok);
        tbuf[0] = llama_vocab_bos(vocab);
        n_tok++;
    }

    llama_memory_seq_rm(llama_get_memory(g_ctx), 0, -1, -1);
    struct llama_batch nb = llama_batch_get_one(tbuf, n_tok);

    struct llama_sampler * chain = llama_sampler_chain_init(llama_sampler_chain_default_params());
    if (temperature > 0.02f) {
        llama_sampler_chain_add(chain, llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(chain, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
    } else {
        llama_sampler_chain_add(chain, llama_sampler_init_greedy());
    }

    int rc = 0;
    int gen = 0;
    const int max_ctx = (int)llama_n_ctx(g_ctx);
    char piece[512];
    for (;;) {
        if (llama_encode(g_ctx, nb) != 0) { set_err("llama_encode failed"); rc = -9; break; }
        llama_token tk = llama_sampler_sample(chain, g_ctx, -1);
        if (llama_vocab_is_eog(vocab, tk)) break;
        int plen = llama_token_to_piece(vocab, tk, piece, (int)sizeof(piece) - 1, 0, true);
        if (plen > 0) { piece[plen] = 0; cb(piece, user); }
        gen++;
        if (gen >= max_tokens) break;
        if (n_tok + gen >= max_ctx - 64) break; /* context pressure: stop cleanly */
        nb = llama_batch_get_one(&tk, 1);
    }
    llama_sampler_free(chain);
    free(tbuf);
    return rc;
}
