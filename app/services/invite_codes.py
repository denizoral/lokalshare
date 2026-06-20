from functools import lru_cache
from math import ceil, log2
from pathlib import Path
from secrets import choice, randbits

CONSONANTS = "bdfghjklmnprstvz"
VOWELS = "aiou"
BITS_PER_CHUNK = 16
WORD_LIST_PATH = Path(__file__).resolve().parent.parent / "data" / "room_words.txt"


def encode_proquint(value: int) -> str:
    return "".join(
        [
            CONSONANTS[(value >> 12) & 0x0F],
            VOWELS[(value >> 10) & 0x03],
            CONSONANTS[(value >> 6) & 0x0F],
            VOWELS[(value >> 4) & 0x03],
            CONSONANTS[value & 0x0F],
        ]
    )


def generate_invite_code(entropy_bits: int = 44) -> str:
    words = load_room_words()

    if words:
        bits_per_word = log2(len(words))
        word_count = max(3, ceil(entropy_bits / bits_per_word))
        return "-".join(choice(words) for _ in range(word_count))

    if entropy_bits < BITS_PER_CHUNK:
        raise ValueError("Invite code entropy must be at least 16 bits.")

    chunk_count = (entropy_bits + BITS_PER_CHUNK - 1) // BITS_PER_CHUNK
    chunks = [
        encode_proquint(randbits(BITS_PER_CHUNK))
        for _ in range(chunk_count)
    ]

    return "-".join(chunks)


@lru_cache(maxsize=1)
def load_room_words() -> tuple[str, ...]:
    if not WORD_LIST_PATH.exists():
        return ()

    return tuple(
        word.strip()
        for word in WORD_LIST_PATH.read_text(encoding="utf-8").splitlines()
        if word.strip()
    )
