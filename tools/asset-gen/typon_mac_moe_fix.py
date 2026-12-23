"""ComfyUI add-on: lets Hunyuan3D 2.1 finish on a Mac (P53). setup_mac.sh copies it into ComfyUI/custom_nodes/.

On Apple's graphics chip (MPS), PyTorch's index_add_ keeps about 1 GB of driver memory each time it is
called with a new number of rows, and empty_cache() does not give it back. Hunyuan3D 2.1's six
mixture-of-experts blocks call it that way once per expert, every sampling step. Measured on an M4 Max
with 48 GB, PyTorch 2.11, ComfyUI 0.37: about 6 GB lost per step, "MPS backend out of memory" at step 9
of 30, while PyTorch's own data stayed at 5.7 GB.

index_put_(accumulate=True) adds the same rows into the same places, and stays flat: same output to
the last bit on the real model, 30 steps at 30.78 GB from first to last.

This swaps in that one change, and only when all of these hold:
  - the Mac's graphics chip is in use,
  - ComfyUI's moe_infer still uses index_add_ (if ComfyUI fixes it upstream, this does nothing).
It adds no boxes to ComfyUI's menu and changes no files.
"""
import inspect
import logging

import torch

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}

log = logging.getLogger(__name__)


@torch.no_grad()
def _moe_infer(self, x, flat_expert_indices, flat_expert_weights):
    # ComfyUI's MoEBlock.moe_infer (hunyuan3dv2_1/hunyuandit.py), with index_add_ replaced by
    # index_put_(accumulate=True). Keep the rest identical to ComfyUI's.
    expert_cache = torch.zeros_like(x)
    idxs = flat_expert_indices.argsort()
    tokens_per_expert = flat_expert_indices.bincount().cumsum(0)
    token_idxs = idxs // self.moe_top_k
    for i, end_idx in enumerate(tokens_per_expert):
        start_idx = 0 if i == 0 else tokens_per_expert[i - 1]
        if start_idx == end_idx:
            continue
        exp_token_idx = token_idxs[start_idx:end_idx]
        expert_out = self.experts[i](x[exp_token_idx])
        expert_out.mul_(flat_expert_weights[idxs[start_idx:end_idx]])
        expert_cache.index_put_((exp_token_idx,), expert_out, accumulate=True)
    return expert_cache


def _install():
    if not torch.backends.mps.is_available():
        return
    try:
        from comfy.ldm.hunyuan3dv2_1 import hunyuandit
        original = hunyuandit.MoEBlock.moe_infer
        source = inspect.getsource(original)
    except Exception as e:  # a ComfyUI without this model, or with it moved
        log.warning("[typon_mac_moe_fix] Hunyuan3D 2.1 not found, nothing changed: %s", e)
        return
    if "index_add_" not in source:
        log.info("[typon_mac_moe_fix] ComfyUI's moe_infer no longer uses index_add_: not needed, nothing changed.")
        return
    hunyuandit.MoEBlock.moe_infer = _moe_infer
    log.info("[typon_mac_moe_fix] Hunyuan3D 2.1 on the Mac: index_add_ replaced with index_put_, "
             "so its memory stays flat.")


_install()
