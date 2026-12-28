"""cave_walls.py, which packs passage walls for the exported map: what comes out is what went in, to a millimetre.
Made-up shapes.   python3 tools/test_cave_walls.py"""
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from cave_walls import pack_walls, unpack_walls


def passage(vertices, size=60.0, offset=(0.0, 0.0, 0.0), **style):
    """A tangle of triangles through all its vertices, the last one included."""
    rng = random.Random(vertices)
    positions = [offset[i % 3] + rng.uniform(0, size) for i in range(vertices * 3)]
    indices = [i for start in range(0, vertices - 2, 3) for i in (start, start + 1, start + 2)]
    return {'positions': positions, 'indices': indices + [0, 1, vertices - 1], **style}


def test_walls_come_back_as_they_were():
    passages = [passage(31, color='#ff0000', opacity=0.3), passage(300, offset=(-5000.0, 2000.0, 250.0), color='#00ff00', opacity=1)]
    data, desc = pack_walls(passages)
    assert desc['bytes'] == len(data)
    unpacked = unpack_walls(data, desc)
    assert len(unpacked) == 2
    for before, after in zip(passages, unpacked):
        assert (after['color'], after['opacity'], after['indices']) == (before['color'], before['opacity'], before['indices'])
        assert max(abs(a - b) for a, b in zip(before['positions'], after['positions'])) < 0.001


def test_arrays_start_where_the_viewer_can_read_them():
    _, desc = pack_walls([passage(5), passage(7)])     # odd sizes: without padding the next array starts in between
    assert all(group['pos_offset'] % 4 == 0 and group['idx_offset'] % 4 == 0 for group in desc['groups'])


def test_a_big_cave_gets_wider_indices():
    for vertices, index_bytes in ((65535, 2), (65536, 4), (70000, 4)):
        big = passage(vertices)
        data, desc = pack_walls([big])
        assert desc['groups'][0]['ibytes'] == index_bytes
        assert unpack_walls(data, desc)[0]['indices'] == big['indices']


def test_a_flat_wall_works():
    flat = {'positions': [0, 0, 7, 10, 0, 7, 0, 10, 7], 'indices': [0, 1, 2]}
    data, desc = pack_walls([flat])
    assert all(abs(a - b) < 0.001 for a, b in zip(flat['positions'], unpack_walls(data, desc)[0]['positions']))


def test_nothing_to_draw():
    for passages in (None, [], [{'positions': [], 'indices': []}], [{'positions': [0] * 9, 'indices': [0, 1]}]):
        assert pack_walls(passages) == (b'', None)


if __name__ == '__main__':
    for name, check in list(globals().items()):
        if name.startswith('test_'):
            check()
            print('ok', name)
