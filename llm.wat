;; Compute kernels of the Qwen3 engine, hand-written WebAssembly (SIMD128 + relaxed SIMD + threads).
;; Every pointer is a byte offset into the shared memory; engine.js lays out the buffers.
;; Q8: blocks of 32 int8 codes and one f16 scale (as in GGUF Q8_0), codes and scales in separate arrays.
;; Scales are never negative (max|x| / 127), so f16 <-> f32 is a shift and a power-of-two multiply.
;; Activations enter matmul as |code| (0..127) plus a sign mask (0 or -1 per byte): the relaxed dot
;; product multiplies a signed byte by a 7-bit one, and that pairing is exact on every platform.
(module
  (import "env" "memory" (memory 1 65536 shared))

  ;; GGUF Q8_0 blocks (f16 scale + 32 int8, 34 bytes) -> code array and scale array.
  (func (export "repack_q8") (param $src i32) (param $blocks i32) (param $q i32) (param $s i32)
    (local $min v128)
    (local.set $min (i8x16.splat (i32.const -127)))
    (block $done (loop $next
      (br_if $done (i32.eqz (local.get $blocks)))
      (i32.store16 (local.get $s) (i32.and (i32.load16_u (local.get $src)) (i32.const 0x7fff)))
      ;; llama.cpp never writes -128; the clamp keeps |code| within 7 bits for any file.
      (v128.store (local.get $q) (i8x16.max_s (v128.load offset=2 (local.get $src)) (local.get $min)))
      (v128.store offset=16 (local.get $q) (i8x16.max_s (v128.load offset=18 (local.get $src)) (local.get $min)))
      (local.set $src (i32.add (local.get $src) (i32.const 34)))
      (local.set $q (i32.add (local.get $q) (i32.const 32)))
      (local.set $s (i32.add (local.get $s) (i32.const 2)))
      (local.set $blocks (i32.sub (local.get $blocks) (i32.const 1)))
      (br $next))))

  ;; The tied embedding and LM head: GGUF Q8_0 blocks -> scales and two nibble planes of u = code + 128.
  ;; The high plane alone is a 4-bit copy of the matrix for the approximate head (matmul_hi); join puts
  ;; the planes back together. In each block, plane byte j holds value j in its low nibble, j + 16 in its high.
  (func (export "repack_split") (param $src i32) (param $blocks i32) (param $hi i32) (param $lo i32) (param $s i32)
    (local $min v128) (local $u0 v128) (local $u1 v128)
    (local.set $min (i8x16.splat (i32.const -127)))
    (block $done (loop $next
      (br_if $done (i32.eqz (local.get $blocks)))
      (i32.store16 (local.get $s) (i32.and (i32.load16_u (local.get $src)) (i32.const 0x7fff)))
      (local.set $u0 (v128.xor (i8x16.max_s (v128.load offset=2 (local.get $src)) (local.get $min)) (i8x16.splat (i32.const 0x80))))
      (local.set $u1 (v128.xor (i8x16.max_s (v128.load offset=18 (local.get $src)) (local.get $min)) (i8x16.splat (i32.const 0x80))))
      (v128.store (local.get $hi) (v128.or (i8x16.shr_u (local.get $u0) (i32.const 4)) (v128.and (local.get $u1) (i8x16.splat (i32.const 0xf0)))))
      (v128.store (local.get $lo) (v128.or (v128.and (local.get $u0) (i8x16.splat (i32.const 0x0f))) (i8x16.shl (local.get $u1) (i32.const 4))))
      (local.set $src (i32.add (local.get $src) (i32.const 34)))
      (local.set $hi (i32.add (local.get $hi) (i32.const 16)))
      (local.set $lo (i32.add (local.get $lo) (i32.const 16)))
      (local.set $s (i32.add (local.get $s) (i32.const 2)))
      (local.set $blocks (i32.sub (local.get $blocks) (i32.const 1)))
      (br $next))))

  ;; n codes (n % 32 == 0) rebuilt from the nibble planes at hi and lo (see repack_split).
  (func (export "join") (param $hi i32) (param $lo i32) (param $n i32) (param $out i32)
    (local $end i32) (local $h v128) (local $l v128)
    (local.set $end (i32.add (local.get $out) (local.get $n)))
    (loop $next
      (local.set $h (v128.load (local.get $hi)))
      (local.set $l (v128.load (local.get $lo)))
      (v128.store (local.get $out) (v128.xor (i8x16.splat (i32.const 0x80))
        (v128.or (i8x16.shl (local.get $h) (i32.const 4)) (v128.and (local.get $l) (i8x16.splat (i32.const 0x0f))))))
      (v128.store offset=16 (local.get $out) (v128.xor (i8x16.splat (i32.const 0x80))
        (v128.or (v128.and (local.get $h) (i8x16.splat (i32.const 0xf0))) (i8x16.shr_u (local.get $l) (i32.const 4)))))
      (local.set $hi (i32.add (local.get $hi) (i32.const 16)))
      (local.set $lo (i32.add (local.get $lo) (i32.const 16)))
      (local.set $out (i32.add (local.get $out) (i32.const 32)))
      (br_if $next (i32.lt_u (local.get $out) (local.get $end)))))

  ;; 16 f32 values at x, times inv, rounded to 16 int8 codes.
  (func $codes16 (param $x i32) (param $inv v128) (result v128)
    (i8x16.narrow_i16x8_s
      (i16x8.narrow_i32x4_s
        (i32x4.trunc_sat_f32x4_s (f32x4.nearest (f32x4.mul (v128.load (local.get $x)) (local.get $inv))))
        (i32x4.trunc_sat_f32x4_s (f32x4.nearest (f32x4.mul (v128.load offset=16 (local.get $x)) (local.get $inv)))))
      (i16x8.narrow_i32x4_s
        (i32x4.trunc_sat_f32x4_s (f32x4.nearest (f32x4.mul (v128.load offset=32 (local.get $x)) (local.get $inv))))
        (i32x4.trunc_sat_f32x4_s (f32x4.nearest (f32x4.mul (v128.load offset=48 (local.get $x)) (local.get $inv)))))))

  ;; n f32 values (n % 32 == 0) -> Q8 codes q and scales s, scale = max|x| / 127.
  (func $quant (export "quant") (param $x i32) (param $n i32) (param $q i32) (param $s i32)
    (local $end i32) (local $m v128) (local $amax f32)
    (local.set $end (i32.add (local.get $x) (i32.shl (local.get $n) (i32.const 2))))
    (loop $block
      (local.set $m (f32x4.max
        (f32x4.max
          (f32x4.max (f32x4.abs (v128.load (local.get $x))) (f32x4.abs (v128.load offset=16 (local.get $x))))
          (f32x4.max (f32x4.abs (v128.load offset=32 (local.get $x))) (f32x4.abs (v128.load offset=48 (local.get $x)))))
        (f32x4.max
          (f32x4.max (f32x4.abs (v128.load offset=64 (local.get $x))) (f32x4.abs (v128.load offset=80 (local.get $x))))
          (f32x4.max (f32x4.abs (v128.load offset=96 (local.get $x))) (f32x4.abs (v128.load offset=112 (local.get $x)))))))
      (local.set $amax (f32.max
        (f32.max (f32x4.extract_lane 0 (local.get $m)) (f32x4.extract_lane 1 (local.get $m)))
        (f32.max (f32x4.extract_lane 2 (local.get $m)) (f32x4.extract_lane 3 (local.get $m)))))
      (i32.store16 (local.get $s) (call $f16 (f32.div (local.get $amax) (f32.const 127))))
      (local.set $m (f32x4.splat
        (select (f32.div (f32.const 127) (local.get $amax)) (f32.const 0) (f32.gt (local.get $amax) (f32.const 0)))))
      (v128.store (local.get $q) (call $codes16 (local.get $x) (local.get $m)))
      (v128.store offset=16 (local.get $q) (call $codes16 (i32.add (local.get $x) (i32.const 64)) (local.get $m)))
      (local.set $x (i32.add (local.get $x) (i32.const 128)))
      (local.set $q (i32.add (local.get $q) (i32.const 32)))
      (local.set $s (i32.add (local.get $s) (i32.const 2)))
      (br_if $block (i32.lt_u (local.get $x) (local.get $end)))))

  ;; f32 >= 0 to f16 bits, rounded: rebias the exponent by 2^-112, then keep the top bits. f32 subnormals
  ;; in the middle step map onto f16 subnormals, so tiny scales stay correct.
  (func $f16 (param $x f32) (result i32)
    (i32.shr_u
      (i32.add (i32.reinterpret_f32 (f32.mul (f32.min (local.get $x) (f32.const 65504)) (f32.const 0x1p-112))) (i32.const 0x1000))
      (i32.const 13)))

  ;; f16 bits (non-negative) to f32.
  (func $f32 (param $h i32) (result f32)
    (f32.mul (f32.reinterpret_i32 (i32.shl (local.get $h) (i32.const 13))) (f32.const 0x1p112)))

  ;; quant, then split each code into |code| (a) and its sign mask (m), the form matmul takes.
  (func (export "quant_act") (param $x i32) (param $n i32) (param $a i32) (param $m i32) (param $s i32)
    (local $end i32) (local $v v128)
    (call $quant (local.get $x) (local.get $n) (local.get $a) (local.get $s))
    (local.set $end (i32.add (local.get $a) (local.get $n)))
    (loop $next
      (local.set $v (v128.load (local.get $a)))
      (v128.store (local.get $m) (i8x16.shr_s (local.get $v) (i32.const 7)))
      (v128.store (local.get $a) (i8x16.abs (local.get $v)))
      (local.set $a (i32.add (local.get $a) (i32.const 16)))
      (local.set $m (i32.add (local.get $m) (i32.const 16)))
      (br_if $next (i32.lt_u (local.get $a) (local.get $end)))))

  ;; out[r] = dot(row r of Q8 matrix w/ws, Q8 activation a/m/xs) for `rows` rows of `cols` (cols % 128 == 0).
  ;; Per 16 bytes: code * sign(x) by xor and subtract, then i8 x i7 dot into i32 lanes. Block sums are
  ;; exact integers; four blocks are reduced to one vector, scaled, and accumulated in one fixed order,
  ;; so the result of a row never depends on how rows are split across threads.
  (func (export "matmul") (param $w i32) (param $ws i32) (param $rows i32) (param $cols i32)
                          (param $a i32) (param $m i32) (param $xs i32) (param $out i32)
    (local $end i32) (local $wp i32) (local $ap i32) (local $mp i32) (local $xp i32)
    (local $sign v128) (local $d0 v128) (local $d1 v128) (local $d2 v128) (local $d3 v128) (local $acc v128)
    (local.set $end (i32.add (local.get $out) (i32.shl (local.get $rows) (i32.const 2))))
    (loop $row
      (local.set $acc (v128.const i32x4 0 0 0 0))
      (local.set $wp (local.get $w)) (local.set $ap (local.get $a)) (local.set $mp (local.get $m)) (local.set $xp (local.get $xs))
      (local.set $w (i32.add (local.get $w) (local.get $cols)))
      (loop $quad
        ;; block 0: bytes 0..31
        (local.set $sign (v128.load (local.get $mp)))
        (local.set $d0 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load (local.get $ap)) (v128.const i32x4 0 0 0 0)))
        (local.set $sign (v128.load offset=16 (local.get $mp)))
        (local.set $d0 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load offset=16 (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load offset=16 (local.get $ap)) (local.get $d0)))
        ;; block 1: bytes 32..63
        (local.set $sign (v128.load offset=32 (local.get $mp)))
        (local.set $d1 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load offset=32 (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load offset=32 (local.get $ap)) (v128.const i32x4 0 0 0 0)))
        (local.set $sign (v128.load offset=48 (local.get $mp)))
        (local.set $d1 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load offset=48 (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load offset=48 (local.get $ap)) (local.get $d1)))
        ;; block 2: bytes 64..95
        (local.set $sign (v128.load offset=64 (local.get $mp)))
        (local.set $d2 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load offset=64 (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load offset=64 (local.get $ap)) (v128.const i32x4 0 0 0 0)))
        (local.set $sign (v128.load offset=80 (local.get $mp)))
        (local.set $d2 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load offset=80 (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load offset=80 (local.get $ap)) (local.get $d2)))
        ;; block 3: bytes 96..127
        (local.set $sign (v128.load offset=96 (local.get $mp)))
        (local.set $d3 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load offset=96 (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load offset=96 (local.get $ap)) (v128.const i32x4 0 0 0 0)))
        (local.set $sign (v128.load offset=112 (local.get $mp)))
        (local.set $d3 (i32x4.relaxed_dot_i8x16_i7x16_add_s
          (i8x16.sub (v128.xor (v128.load offset=112 (local.get $wp)) (local.get $sign)) (local.get $sign))
          (v128.load offset=112 (local.get $ap)) (local.get $d3)))
        ;; [sum d0, sum d1, sum d2, sum d3] by two rounds of even/odd lane unzip (uzp1/uzp2 on arm64)
        (local.set $d0 (i32x4.add
          (i8x16.shuffle 0 1 2 3 8 9 10 11 16 17 18 19 24 25 26 27 (local.get $d0) (local.get $d1))
          (i8x16.shuffle 4 5 6 7 12 13 14 15 20 21 22 23 28 29 30 31 (local.get $d0) (local.get $d1))))
        (local.set $d2 (i32x4.add
          (i8x16.shuffle 0 1 2 3 8 9 10 11 16 17 18 19 24 25 26 27 (local.get $d2) (local.get $d3))
          (i8x16.shuffle 4 5 6 7 12 13 14 15 20 21 22 23 28 29 30 31 (local.get $d2) (local.get $d3))))
        (local.set $d0 (i32x4.add
          (i8x16.shuffle 0 1 2 3 8 9 10 11 16 17 18 19 24 25 26 27 (local.get $d0) (local.get $d2))
          (i8x16.shuffle 4 5 6 7 12 13 14 15 20 21 22 23 28 29 30 31 (local.get $d0) (local.get $d2))))
        ;; times weight scale * activation scale, four f16 scales of each widened to f32
        (local.set $acc (f32x4.add (local.get $acc)
          (f32x4.mul (f32x4.convert_i32x4_s (local.get $d0)) (f32x4.mul
            (f32x4.mul (i32x4.shl (v128.load16x4_u (local.get $ws)) (i32.const 13)) (v128.const f32x4 0x1p112 0x1p112 0x1p112 0x1p112))
            (f32x4.mul (i32x4.shl (v128.load16x4_u (local.get $xp)) (i32.const 13)) (v128.const f32x4 0x1p112 0x1p112 0x1p112 0x1p112))))))
        (local.set $wp (i32.add (local.get $wp) (i32.const 128)))
        (local.set $ap (i32.add (local.get $ap) (i32.const 128)))
        (local.set $mp (i32.add (local.get $mp) (i32.const 128)))
        (local.set $ws (i32.add (local.get $ws) (i32.const 8)))
        (local.set $xp (i32.add (local.get $xp) (i32.const 8)))
        (br_if $quad (i32.lt_u (local.get $wp) (local.get $w))))
      (f32.store (local.get $out) (f32.add
        (f32.add (f32x4.extract_lane 0 (local.get $acc)) (f32x4.extract_lane 1 (local.get $acc)))
        (f32.add (f32x4.extract_lane 2 (local.get $acc)) (f32x4.extract_lane 3 (local.get $acc)))))
      (local.set $out (i32.add (local.get $out) (i32.const 4)))
      (br_if $row (i32.lt_u (local.get $out) (local.get $end)))))

  ;; Approximate LM head: out[r] ~ dot(row r, x) from the high nibble plane alone (see repack_split), half
  ;; the bytes of matmul. A nibble n stands for the centre of its 16 codes, 16n - 120, so a block sums to
  ;; 16 * dot(n, x) - 120 * sum(x). The nibbles (0..15) are the 7-bit operand of the relaxed dot, the signed
  ;; codes x (from quant) the other: no sign trick. sums: scratch for 120 * sum(x) of each block.
  ;; Returns the largest of the rows' results.
  (func (export "matmul_hi") (param $w i32) (param $ws i32) (param $rows i32) (param $cols i32)
                             (param $x i32) (param $xs i32) (param $sums i32) (param $out i32) (result f32)
    (local $end i32) (local $wp i32) (local $xp i32) (local $sp i32) (local $xsp i32) (local $low v128) (local $h v128)
    (local $d0 v128) (local $d1 v128) (local $d2 v128) (local $d3 v128) (local $acc v128) (local $v f32) (local $max f32)
    (local.set $max (f32.const -inf))
    (local.set $low (i8x16.splat (i32.const 0x0f)))
    (local.set $xp (local.get $x)) (local.set $sp (local.get $sums))
    (local.set $end (i32.add (local.get $x) (local.get $cols)))
    (loop $sum
      (local.set $d0 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load (local.get $xp)) (i8x16.splat (i32.const 1))
        (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=16 (local.get $xp)) (i8x16.splat (i32.const 1)) (v128.const i32x4 0 0 0 0))))
      (i32.store (local.get $sp) (i32.mul (i32.const 120) (i32.add
        (i32.add (i32x4.extract_lane 0 (local.get $d0)) (i32x4.extract_lane 1 (local.get $d0)))
        (i32.add (i32x4.extract_lane 2 (local.get $d0)) (i32x4.extract_lane 3 (local.get $d0))))))
      (local.set $xp (i32.add (local.get $xp) (i32.const 32)))
      (local.set $sp (i32.add (local.get $sp) (i32.const 4)))
      (br_if $sum (i32.lt_u (local.get $xp) (local.get $end))))
    (local.set $end (i32.add (local.get $out) (i32.shl (local.get $rows) (i32.const 2))))
    (loop $row
      (local.set $acc (v128.const i32x4 0 0 0 0))
      (local.set $wp (local.get $w)) (local.set $xp (local.get $x)) (local.set $sp (local.get $sums)) (local.set $xsp (local.get $xs))
      (local.set $w (i32.add (local.get $w) (i32.shr_u (local.get $cols) (i32.const 1))))
      (loop $quad
        (local.set $h (v128.load (local.get $wp)))
        (local.set $d0 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load (local.get $xp)) (v128.and (local.get $h) (local.get $low)) (v128.const i32x4 0 0 0 0)))
        (local.set $d0 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=16 (local.get $xp)) (i8x16.shr_u (local.get $h) (i32.const 4)) (local.get $d0)))
        (local.set $h (v128.load offset=16 (local.get $wp)))
        (local.set $d1 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=32 (local.get $xp)) (v128.and (local.get $h) (local.get $low)) (v128.const i32x4 0 0 0 0)))
        (local.set $d1 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=48 (local.get $xp)) (i8x16.shr_u (local.get $h) (i32.const 4)) (local.get $d1)))
        (local.set $h (v128.load offset=32 (local.get $wp)))
        (local.set $d2 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=64 (local.get $xp)) (v128.and (local.get $h) (local.get $low)) (v128.const i32x4 0 0 0 0)))
        (local.set $d2 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=80 (local.get $xp)) (i8x16.shr_u (local.get $h) (i32.const 4)) (local.get $d2)))
        (local.set $h (v128.load offset=48 (local.get $wp)))
        (local.set $d3 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=96 (local.get $xp)) (v128.and (local.get $h) (local.get $low)) (v128.const i32x4 0 0 0 0)))
        (local.set $d3 (i32x4.relaxed_dot_i8x16_i7x16_add_s (v128.load offset=112 (local.get $xp)) (i8x16.shr_u (local.get $h) (i32.const 4)) (local.get $d3)))
        ;; [16 * dot - 120 * sum] of the four blocks, reduced as in matmul
        (local.set $d0 (i32x4.add
          (i8x16.shuffle 0 1 2 3 8 9 10 11 16 17 18 19 24 25 26 27 (local.get $d0) (local.get $d1))
          (i8x16.shuffle 4 5 6 7 12 13 14 15 20 21 22 23 28 29 30 31 (local.get $d0) (local.get $d1))))
        (local.set $d2 (i32x4.add
          (i8x16.shuffle 0 1 2 3 8 9 10 11 16 17 18 19 24 25 26 27 (local.get $d2) (local.get $d3))
          (i8x16.shuffle 4 5 6 7 12 13 14 15 20 21 22 23 28 29 30 31 (local.get $d2) (local.get $d3))))
        (local.set $d0 (i32x4.sub (i32x4.shl (i32x4.add
          (i8x16.shuffle 0 1 2 3 8 9 10 11 16 17 18 19 24 25 26 27 (local.get $d0) (local.get $d2))
          (i8x16.shuffle 4 5 6 7 12 13 14 15 20 21 22 23 28 29 30 31 (local.get $d0) (local.get $d2))) (i32.const 4)) (v128.load (local.get $sp))))
        (local.set $acc (f32x4.add (local.get $acc)
          (f32x4.mul (f32x4.convert_i32x4_s (local.get $d0)) (f32x4.mul
            (f32x4.mul (i32x4.shl (v128.load16x4_u (local.get $ws)) (i32.const 13)) (v128.const f32x4 0x1p112 0x1p112 0x1p112 0x1p112))
            (f32x4.mul (i32x4.shl (v128.load16x4_u (local.get $xsp)) (i32.const 13)) (v128.const f32x4 0x1p112 0x1p112 0x1p112 0x1p112))))))
        (local.set $wp (i32.add (local.get $wp) (i32.const 64)))
        (local.set $xp (i32.add (local.get $xp) (i32.const 128)))
        (local.set $sp (i32.add (local.get $sp) (i32.const 16)))
        (local.set $ws (i32.add (local.get $ws) (i32.const 8)))
        (local.set $xsp (i32.add (local.get $xsp) (i32.const 8)))
        (br_if $quad (i32.lt_u (local.get $wp) (local.get $w))))
      (local.set $v (f32.add
        (f32.add (f32x4.extract_lane 0 (local.get $acc)) (f32x4.extract_lane 1 (local.get $acc)))
        (f32.add (f32x4.extract_lane 2 (local.get $acc)) (f32x4.extract_lane 3 (local.get $acc)))))
      (f32.store (local.get $out) (local.get $v))
      (local.set $max (f32.max (local.get $max) (local.get $v)))
      (local.set $out (i32.add (local.get $out) (i32.const 4)))
      (br_if $row (i32.lt_u (local.get $out) (local.get $end))))
    (local.get $max))

  ;; out[0..128) = sum over n rows t of p[t] * dequant(V row t); a V row is 128 codes and 4 scales.
  (func (export "wsum") (param $vq i32) (param $vs i32) (param $n i32) (param $p i32) (param $out i32)
    (local $b i32) (local $t i32) (local $qp i32) (local $sp i32) (local $pp i32) (local $c v128)
    (local $lo v128) (local $hi v128)
    (local $a0 v128) (local $a1 v128) (local $a2 v128) (local $a3 v128)
    (local $a4 v128) (local $a5 v128) (local $a6 v128) (local $a7 v128)
    (loop $block
      (local.set $a0 (v128.const i32x4 0 0 0 0)) (local.set $a1 (v128.const i32x4 0 0 0 0))
      (local.set $a2 (v128.const i32x4 0 0 0 0)) (local.set $a3 (v128.const i32x4 0 0 0 0))
      (local.set $a4 (v128.const i32x4 0 0 0 0)) (local.set $a5 (v128.const i32x4 0 0 0 0))
      (local.set $a6 (v128.const i32x4 0 0 0 0)) (local.set $a7 (v128.const i32x4 0 0 0 0))
      (local.set $qp (i32.add (local.get $vq) (i32.shl (local.get $b) (i32.const 5))))
      (local.set $sp (i32.add (local.get $vs) (i32.shl (local.get $b) (i32.const 1))))
      (local.set $pp (local.get $p))
      (local.set $t (local.get $n))
      (loop $pos
        (local.set $c (f32x4.splat (f32.mul (f32.load (local.get $pp)) (call $f32 (i32.load16_u (local.get $sp))))))
        (local.set $lo (i16x8.extend_low_i8x16_s (v128.load (local.get $qp))))
        (local.set $hi (i16x8.extend_high_i8x16_s (v128.load (local.get $qp))))
        (local.set $a0 (f32x4.add (local.get $a0) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $lo))))))
        (local.set $a1 (f32x4.add (local.get $a1) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $lo))))))
        (local.set $a2 (f32x4.add (local.get $a2) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $hi))))))
        (local.set $a3 (f32x4.add (local.get $a3) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $hi))))))
        (local.set $lo (i16x8.extend_low_i8x16_s (v128.load offset=16 (local.get $qp))))
        (local.set $hi (i16x8.extend_high_i8x16_s (v128.load offset=16 (local.get $qp))))
        (local.set $a4 (f32x4.add (local.get $a4) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $lo))))))
        (local.set $a5 (f32x4.add (local.get $a5) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $lo))))))
        (local.set $a6 (f32x4.add (local.get $a6) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $hi))))))
        (local.set $a7 (f32x4.add (local.get $a7) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $hi))))))
        (local.set $qp (i32.add (local.get $qp) (i32.const 128)))
        (local.set $sp (i32.add (local.get $sp) (i32.const 8)))
        (local.set $pp (i32.add (local.get $pp) (i32.const 4)))
        (local.set $t (i32.sub (local.get $t) (i32.const 1)))
        (br_if $pos (local.get $t)))
      (v128.store (local.get $out) (local.get $a0))
      (v128.store offset=16 (local.get $out) (local.get $a1))
      (v128.store offset=32 (local.get $out) (local.get $a2))
      (v128.store offset=48 (local.get $out) (local.get $a3))
      (v128.store offset=64 (local.get $out) (local.get $a4))
      (v128.store offset=80 (local.get $out) (local.get $a5))
      (v128.store offset=96 (local.get $out) (local.get $a6))
      (v128.store offset=112 (local.get $out) (local.get $a7))
      (local.set $out (i32.add (local.get $out) (i32.const 128)))
      (local.set $b (i32.add (local.get $b) (i32.const 1)))
      (br_if $block (i32.lt_u (local.get $b) (i32.const 4)))))

  ;; e^x for four lanes: Cephes expf (range reduction by ln 2, degree-6 polynomial), rel. error ~1e-7.
  (func $exp (param $x v128) (result v128)
    (local $n v128) (local $r v128) (local $p v128)
    (local.set $x (f32x4.min (f32x4.max (local.get $x) (f32x4.splat (f32.const -87.3))) (f32x4.splat (f32.const 88))))
    (local.set $n (f32x4.nearest (f32x4.mul (local.get $x) (f32x4.splat (f32.const 1.44269504)))))
    (local.set $r (f32x4.sub
      (f32x4.sub (local.get $x) (f32x4.mul (local.get $n) (f32x4.splat (f32.const 0.693359375))))
      (f32x4.mul (local.get $n) (f32x4.splat (f32.const -2.12194440e-4)))))
    (local.set $p (f32x4.add (f32x4.mul (local.get $r) (f32x4.splat (f32.const 1.9875691500e-4))) (f32x4.splat (f32.const 1.3981999507e-3))))
    (local.set $p (f32x4.add (f32x4.mul (local.get $p) (local.get $r)) (f32x4.splat (f32.const 8.3334519073e-3))))
    (local.set $p (f32x4.add (f32x4.mul (local.get $p) (local.get $r)) (f32x4.splat (f32.const 4.1665795894e-2))))
    (local.set $p (f32x4.add (f32x4.mul (local.get $p) (local.get $r)) (f32x4.splat (f32.const 1.6666665459e-1))))
    (local.set $p (f32x4.add (f32x4.mul (local.get $p) (local.get $r)) (f32x4.splat (f32.const 5.0000001201e-1))))
    (local.set $p (f32x4.add
      (f32x4.add (f32x4.mul (local.get $p) (f32x4.mul (local.get $r) (local.get $r))) (local.get $r))
      (f32x4.splat (f32.const 1))))
    (f32x4.mul (local.get $p)
      (i32x4.shl (i32x4.add (i32x4.trunc_sat_f32x4_s (local.get $n)) (i32x4.splat (i32.const 127))) (i32.const 23))))

  ;; In place: x[i] = softmax(x * scale) over n values (any n).
  (func (export "softmax") (param $x i32) (param $n i32) (param $scale f32)
    (local $p i32) (local $vend i32) (local $end i32) (local $v v128) (local $max f32) (local $sum v128) (local $tail f32)
    (local.set $end (i32.add (local.get $x) (i32.shl (local.get $n) (i32.const 2))))
    (local.set $vend (i32.add (local.get $x) (i32.shl (i32.and (local.get $n) (i32.const -4)) (i32.const 2))))
    (local.set $v (f32x4.splat (f32.const -inf)))
    (local.set $p (local.get $x))
    (block $done (loop $next
      (br_if $done (i32.ge_u (local.get $p) (local.get $vend)))
      (local.set $v (f32x4.max (local.get $v) (v128.load (local.get $p))))
      (local.set $p (i32.add (local.get $p) (i32.const 16)))
      (br $next)))
    (local.set $max (f32.max
      (f32.max (f32x4.extract_lane 0 (local.get $v)) (f32x4.extract_lane 1 (local.get $v)))
      (f32.max (f32x4.extract_lane 2 (local.get $v)) (f32x4.extract_lane 3 (local.get $v)))))
    (block $done (loop $next
      (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
      (local.set $max (f32.max (local.get $max) (f32.load (local.get $p))))
      (local.set $p (i32.add (local.get $p) (i32.const 4)))
      (br $next)))
    ;; e^((x - max) * scale), summed
    (local.set $v (f32x4.splat (f32.mul (local.get $max) (local.get $scale))))
    (local.set $sum (f32x4.splat (f32.const 0)))
    (local.set $p (local.get $x))
    (block $done (loop $next
      (br_if $done (i32.ge_u (local.get $p) (local.get $vend)))
      (v128.store (local.get $p) (call $exp (f32x4.sub (f32x4.mul (v128.load (local.get $p)) (f32x4.splat (local.get $scale))) (local.get $v))))
      (local.set $sum (f32x4.add (local.get $sum) (v128.load (local.get $p))))
      (local.set $p (i32.add (local.get $p) (i32.const 16)))
      (br $next)))
    (block $done (loop $next
      (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
      (local.set $tail (f32x4.extract_lane 0
        (call $exp (f32x4.sub (f32x4.splat (f32.mul (f32.load (local.get $p)) (local.get $scale))) (local.get $v)))))
      (f32.store (local.get $p) (local.get $tail))
      (local.set $sum (f32x4.add (local.get $sum) (f32x4.replace_lane 0 (v128.const i32x4 0 0 0 0) (local.get $tail))))
      (local.set $p (i32.add (local.get $p) (i32.const 4)))
      (br $next)))
    (call $scale (local.get $x) (local.get $n) (f32.div (f32.const 1) (f32.add
      (f32.add (f32x4.extract_lane 0 (local.get $sum)) (f32x4.extract_lane 1 (local.get $sum)))
      (f32.add (f32x4.extract_lane 2 (local.get $sum)) (f32x4.extract_lane 3 (local.get $sum)))))))

  ;; In place: x[i] *= c over n values (any n).
  (func $scale (param $x i32) (param $n i32) (param $c f32)
    (local $end i32) (local $vend i32) (local $cv v128)
    (local.set $end (i32.add (local.get $x) (i32.shl (local.get $n) (i32.const 2))))
    (local.set $vend (i32.add (local.get $x) (i32.shl (i32.and (local.get $n) (i32.const -4)) (i32.const 2))))
    (local.set $cv (f32x4.splat (local.get $c)))
    (block $done (loop $next
      (br_if $done (i32.ge_u (local.get $x) (local.get $vend)))
      (v128.store (local.get $x) (f32x4.mul (v128.load (local.get $x)) (local.get $cv)))
      (local.set $x (i32.add (local.get $x) (i32.const 16)))
      (br $next)))
    (block $done (loop $next
      (br_if $done (i32.ge_u (local.get $x) (local.get $end)))
      (f32.store (local.get $x) (f32.mul (f32.load (local.get $x)) (local.get $c)))
      (local.set $x (i32.add (local.get $x) (i32.const 4)))
      (br $next))))

  ;; out = x / rms(x) * g over n values (n % 4 == 0); out may equal x.
  (func (export "rmsnorm") (param $x i32) (param $g i32) (param $n i32) (param $eps f32) (param $out i32)
    (local $p i32) (local $end i32) (local $ss v128) (local $inv v128)
    (local.set $end (i32.add (local.get $x) (i32.shl (local.get $n) (i32.const 2))))
    (local.set $ss (f32x4.splat (f32.const 0)))
    (local.set $p (local.get $x))
    (loop $next
      (local.set $ss (f32x4.add (local.get $ss) (f32x4.mul (v128.load (local.get $p)) (v128.load (local.get $p)))))
      (local.set $p (i32.add (local.get $p) (i32.const 16)))
      (br_if $next (i32.lt_u (local.get $p) (local.get $end))))
    (local.set $inv (f32x4.splat (f32.div (f32.const 1) (f32.sqrt (f32.add (local.get $eps) (f32.div
      (f32.add
        (f32.add (f32x4.extract_lane 0 (local.get $ss)) (f32x4.extract_lane 1 (local.get $ss)))
        (f32.add (f32x4.extract_lane 2 (local.get $ss)) (f32x4.extract_lane 3 (local.get $ss))))
      (f32.convert_i32_u (local.get $n))))))))
    (loop $next
      (v128.store (local.get $out) (f32x4.mul (f32x4.mul (v128.load (local.get $x)) (local.get $inv)) (v128.load (local.get $g))))
      (local.set $x (i32.add (local.get $x) (i32.const 16)))
      (local.set $g (i32.add (local.get $g) (i32.const 16)))
      (local.set $out (i32.add (local.get $out) (i32.const 16)))
      (br_if $next (i32.lt_u (local.get $x) (local.get $end)))))

  ;; NeoX rotation of one 128-value head in place: pairs (i, i+64); cs = 64 cosines then 64 sines.
  (func (export "rope") (param $v i32) (param $cs i32)
    (local $end i32) (local $x0 v128) (local $x1 v128) (local $c v128) (local $s v128)
    (local.set $end (i32.add (local.get $v) (i32.const 256)))
    (loop $next
      (local.set $x0 (v128.load (local.get $v)))
      (local.set $x1 (v128.load offset=256 (local.get $v)))
      (local.set $c (v128.load (local.get $cs)))
      (local.set $s (v128.load offset=256 (local.get $cs)))
      (v128.store (local.get $v) (f32x4.sub (f32x4.mul (local.get $x0) (local.get $c)) (f32x4.mul (local.get $x1) (local.get $s))))
      (v128.store offset=256 (local.get $v) (f32x4.add (f32x4.mul (local.get $x1) (local.get $c)) (f32x4.mul (local.get $x0) (local.get $s))))
      (local.set $v (i32.add (local.get $v) (i32.const 16)))
      (local.set $cs (i32.add (local.get $cs) (i32.const 16)))
      (br_if $next (i32.lt_u (local.get $v) (local.get $end)))))

  ;; Orthonormal Walsh-Hadamard transform of one 128-value head in place; it is its own inverse.
  ;; Rotating q and k alike keeps every score, and it spreads the outlier channels of k_norm over
  ;; all 128 values, so a per-32 int8 block no longer flattens the small ones.
  (func (export "hadamard") (param $v i32)
    (local $i i32) (local $h i32) (local $x v128) (local $a v128) (local $b v128)
    ;; strides 1 and 2 inside each vector, with the 1/sqrt(128) folded in
    (loop $lanes
      (local.set $x (f32x4.mul (v128.load (i32.add (local.get $v) (local.get $i))) (f32x4.splat (f32.const 0.08838834764831845))))
      (local.set $x (f32x4.add (i8x16.shuffle 4 5 6 7 0 1 2 3 12 13 14 15 8 9 10 11 (local.get $x) (local.get $x))
        (v128.xor (local.get $x) (v128.const i32x4 0 0x80000000 0 0x80000000))))
      (local.set $x (f32x4.add (i8x16.shuffle 8 9 10 11 12 13 14 15 0 1 2 3 4 5 6 7 (local.get $x) (local.get $x))
        (v128.xor (local.get $x) (v128.const i32x4 0 0 0x80000000 0x80000000))))
      (v128.store (i32.add (local.get $v) (local.get $i)) (local.get $x))
      (local.set $i (i32.add (local.get $i) (i32.const 16)))
      (br_if $lanes (i32.lt_u (local.get $i) (i32.const 512))))
    ;; strides 4 to 64 between vectors; $h is the stride in bytes
    (local.set $h (i32.const 16))
    (loop $stage
      (local.set $i (i32.const 0))
      (loop $pair
        (if (i32.eqz (i32.and (local.get $i) (local.get $h)))
          (then
            (local.set $a (v128.load (i32.add (local.get $v) (local.get $i))))
            (local.set $b (v128.load (i32.add (local.get $v) (i32.add (local.get $i) (local.get $h)))))
            (v128.store (i32.add (local.get $v) (local.get $i)) (f32x4.add (local.get $a) (local.get $b)))
            (v128.store (i32.add (local.get $v) (i32.add (local.get $i) (local.get $h))) (f32x4.sub (local.get $a) (local.get $b)))))
        (local.set $i (i32.add (local.get $i) (i32.const 16)))
        (br_if $pair (i32.lt_u (local.get $i) (i32.const 512))))
      (local.set $h (i32.shl (local.get $h) (i32.const 1)))
      (br_if $stage (i32.lt_u (local.get $h) (i32.const 512)))))

  ;; out = silu(g) * u = g / (1 + e^-g) * u over n values (n % 4 == 0).
  (func (export "swiglu") (param $g i32) (param $u i32) (param $n i32) (param $out i32)
    (local $end i32) (local $x v128)
    (local.set $end (i32.add (local.get $g) (i32.shl (local.get $n) (i32.const 2))))
    (loop $next
      (local.set $x (v128.load (local.get $g)))
      (v128.store (local.get $out) (f32x4.mul (v128.load (local.get $u))
        (f32x4.div (local.get $x) (f32x4.add (f32x4.splat (f32.const 1)) (call $exp (f32x4.neg (local.get $x)))))))
      (local.set $g (i32.add (local.get $g) (i32.const 16)))
      (local.set $u (i32.add (local.get $u) (i32.const 16)))
      (local.set $out (i32.add (local.get $out) (i32.const 16)))
      (br_if $next (i32.lt_u (local.get $g) (local.get $end)))))

  ;; x += y over n values (n % 4 == 0).
  (func (export "add") (param $x i32) (param $y i32) (param $n i32)
    (local $end i32)
    (local.set $end (i32.add (local.get $x) (i32.shl (local.get $n) (i32.const 2))))
    (loop $next
      (v128.store (local.get $x) (f32x4.add (v128.load (local.get $x)) (v128.load (local.get $y))))
      (local.set $x (i32.add (local.get $x) (i32.const 16)))
      (local.set $y (i32.add (local.get $y) (i32.const 16)))
      (br_if $next (i32.lt_u (local.get $x) (local.get $end)))))

  ;; One Q8 row of n values (n % 32 == 0) to f32: the embedding lookup.
  (func (export "dequant") (param $q i32) (param $s i32) (param $n i32) (param $out i32)
    (local $end i32) (local $c v128) (local $lo v128) (local $hi v128) (local $i i32)
    (local.set $end (i32.add (local.get $q) (local.get $n)))
    (loop $block
      (local.set $c (f32x4.splat (call $f32 (i32.load16_u (local.get $s)))))
      (local.set $i (i32.const 0))
      (loop $half
        (local.set $lo (i16x8.extend_low_i8x16_s (v128.load (local.get $q))))
        (local.set $hi (i16x8.extend_high_i8x16_s (v128.load (local.get $q))))
        (v128.store (local.get $out) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $lo)))))
        (v128.store offset=16 (local.get $out) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $lo)))))
        (v128.store offset=32 (local.get $out) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $hi)))))
        (v128.store offset=48 (local.get $out) (f32x4.mul (local.get $c) (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $hi)))))
        (local.set $q (i32.add (local.get $q) (i32.const 16)))
        (local.set $out (i32.add (local.get $out) (i32.const 64)))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br_if $half (i32.lt_u (local.get $i) (i32.const 2))))
      (local.set $s (i32.add (local.get $s) (i32.const 2)))
      (br_if $block (i32.lt_u (local.get $q) (local.get $end)))))
)
