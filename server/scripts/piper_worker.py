import base64
import io
import json
import sys
import wave

try:
    from piper_tts import PiperVoice, SynthesisConfig
except ImportError:
    from piper import PiperVoice, SynthesisConfig  # type: ignore


def main() -> None:
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: piper_worker.py <model_onnx_path>\n")
        sys.exit(1)

    model_path = sys.argv[1]
    voice = PiperVoice.load(model_path)
    syn_config = SynthesisConfig(
        length_scale=0.92,
        noise_scale=0.667,
        noise_w_scale=0.8,
    )

    # Signal readiness
    sys.stdout.write(json.dumps({"ready": True}) + "\n")
    sys.stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue

        req_id = ""
        try:
            payload = json.loads(line)
            req_id = str(payload.get("id", ""))
            text = str(payload.get("text", "")).strip()
            if not text:
                raise ValueError("Empty text")

            buf = io.BytesIO()
            with wave.open(buf, "wb") as wf:
                voice.synthesize_wav(text, wf, syn_config=syn_config)

            wav_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            sys.stdout.write(json.dumps({"id": req_id, "wavBase64": wav_b64}) + "\n")
            sys.stdout.flush()
        except Exception as exc:
            sys.stdout.write(json.dumps({"id": req_id, "error": str(exc)}) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
