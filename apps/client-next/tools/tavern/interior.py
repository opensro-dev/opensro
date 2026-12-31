# Taproom, kitchen, stage and upper gallery built with the shared timber and tile tools.
def curtain(x,y,z,s,h=9):
    for i in range(12):
        def p(j,k):
            t=k/16
            u=j/12
            width=1.1+2.7*(abs(t-.39)*1.6)**1.5
            return (x+s*(u*width-.61),y+h*t,z+.25*cos(u*19)+.23*sin(t*7))
        for j in range(16):
            face(gold if i==11 else (silk,red,0x781727)[i%3],p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1))
    post(x,y+.39*h,z,.92,.3,gold)
    line((x,y+.39*h,z+.78),(x+s*.43,y+.39*h-1.6,z+.8),.07,trim)
def cushion(x,z,y,c=silk):
    box(x,y,z,2.4,.15,2,dark)
    box(x,y+.15,z,2.32,.08,1.94,gold)
    box(x,y+.23,z,2.25,.25,1.9,c)
    post(x,y+.48,z,.12,.02,trim)
def stage():
    for y,r,h,c in [(0,7,.22,dark),(.22,6.8,.12,trim),(.34,6.5,.34,wood),(.68,6.55,.07,gold),(.75,6.48,.05,oak)]:
        post(39,y,-19,r,h,c,8)
    post(39,.8,-19,5.4,.025,silk,8)
    post(39,.825,-19,5.23,.02,trim,8)
    post(39,.845,-19,5.11,.02,0x81252b,8)
    box(39,0,-24.25,12.4,1.02,.64,wood)
    sea_panel(39,1,-24.24,12,7)
    for s in (-1,1):
        a=39+s*5.7
        post(a,0,-16,.38,10.8,red)
        for h in (1,9.7,10.5):post(a,h,-16,.45,.17,gold)
        curtain(a,.8,-16,-s,10)
        line((a,10.69,-16),(a-s*1.25,10.69,-20),.19,dark)
        line((a-s*1.25,10.69,-20),(a-s*1.25,7.88,-24.25),.15,trim)
        lantern(a-s*1.25,8,-20,.67,hook=10.69)
        cushion(39+s*3.4,-20,.87)
        x=39+s*4.8
        for y,r,h,r2 in [(0,.72,.23,.47),(.23,.36,.91,.35),(1.14,.36,.55,1),(1.69,1,.59,.79),(2.28,.88,.62,.18)]:
            post(x,y,-12.5,r,h,0x9a6a37,12,r2)
        for a1 in (-1,1):line((x+.86*a1,1.73,-12.5),(x+1.23*a1,2.54,-12.5),.09,trim)
    box(39,10.52,-16,13,.64,.65,dark)
    swag(33.3,44.7,10.35,-16)
def kitchen():
    box(45,0,-32.8,20,8,.6,dark)
    # Put the kitchen opening beside the stage backdrop. Tables can be
    # served without cutting across the performance platform.
    for a,w in [(39.9,9.8),(52.5,5)]:
        box(a,0,-25.5,w,4,.4,wood)
        screen(a,3.8,-25.5,w-.5,3.4)
    box(35,0,-29,.5,7.3,7,wood)
    box(45,7.1,-25.5,20,.43,.72,wood)
    for j in range(4):
        for i in range(6):box(36.76+i*1.34+.31*(j%2),j*.49,-30.68,1.31,.47,3,stone)
    for a in (38,42):
        box(a,.21,-29.13,1.4,1.04,.16,iron)
        for i in (-.39,0,.39):post(a+i,.29,-29,.29,.72,lit,6,.04)
        post(a,1.94,-30.7,.61,.84,iron,16,1.32)
        post(a,2.78,-30.7,1.28,.05,0xb66023,16)
        line((a+.8,2.61,-30.7),(a+1.8,3,-30.7),.12,dark)
    box(47,1.69,-31,5,.25,2.6,oak)
    for i in (45,49):
        for j in (-31.8,-30.2):box(i,0,j,.25,1.7,.25,wood)
    for i in range(3):
        post(45.20+i*.98,1.94,-31,.32,.36,china,9,.45)
        jar(51.5,0,-31+i*2.15,1.08)
        post(54,0,-31+i*2.15,.88,1.95,0xb99464,9,.62)
        post(54,1.95,-31+i*2.15,.24,.31,trim,7,.5)
    box(47.4,7.1,-29,.5,.31,7.5,dark)
    lantern(47.4,5.8,-28,.56,True,hook=7.21)
    for x in (44.8,50):
        post(x,0,-25.5,.18,7.2,red)
        curtain(x,3.8,-25.5,1 if x<47 else -1,3.3)

def runner(x,z,y,width,length,color):
    # Narrow woven bands mark the public aisles and both stair landings.
    box(x,y,z,width,.031,length,color)
    for sign in (-1,1):
        for offset,w,c in [(.18,.13,trim),(.42,.06,paper)]:
            box(x+sign*(width/2-offset),y+.031,z,w,.012,length,c)
        for k in range(2):
            box(x,y+.044,z+sign*(length/2-.23-k*.25),width-.68,.012,.09,trim)
        for k in range(-2,3):
            post(x+k*.61,y+.048,z+sign*(length/2-1),.23,.014,trim,4)
def hall():
    # Fold back the street screen against the counter. A direct line at
    # z=-17 now leads from the vestibule to the central service aisle.
    start=len(verts)
    screen(-47,0,-20.3,1.18,5.64)
    rotate_since(start,-47,-20.3,-pi/2)
    runner(14,-9,0,7,11,0x762727)
    runner(-51.5,-16.9,0,4.8,6,indigo)
    runner(-42,-37.4,0,7,9,indigo)
    for x,z in [(-44,-10),(-30,-10),(-15,-10),(-1,-10),(-7,-23)]:
        square(x,z)
        # Keep the low trailing tassels away from the bar camera sightline.
        box(x,12.08,z+1.06,.37,.45,2.52,wood)
        lantern(x,9.12,z+2.18,.54,hook=12.3)
    # L counter, open at the west end for staff.
    box(-34.75,0,-22.3,32.5,1.84,2,wood)
    box(-34.77,1.84,-22.3,32.9,.22,2.4,oak)
    box(-19.5,0,-25.34,2,1.84,4.08,wood)
    box(-19.5,1.84,-25.5,2.36,.22,4,oak)
    for x in (-48,-42,-36,-30,-24):
        box(x,.15,-21.27,5.56,1.5,.1,trim)
        box(x,.25,-21.19,5.3,1.31,.1,wood)
        rod((x,.96,-21.12),(x,.96,-21.04),.47,gold,8)
        candle(-39.25 if x==-42 else x+1.6,2.06,-22.3)
    for x in (-45,-33,-21):
        jar(x,2.06,-22.51,.7)
        lantern(x,6.8,-23,.63,hook=12.3)
    for x in (-44,-29):
        cabinet(x,0,-27.92)
        for i in range(4):jar(x-5+i*3,7.45,-27.38,.58)
        for s in (-1,1):
            post(x+s*6.6,7.45,-28.5,.16,4.35,wood)
        box(x,11.58,-28.5,14.4,.48,.68,trim)
    for x in (-33.5,-29,-24.5):
        box(x,8.94,-28.52,4.43,2.64,.24,dark)
        box(x,9.15,-28.36,4,2.2,.12,paper)
        for u in (-1.71,1.71):
            box(x+u,9.15,-28.24,.11,2.2,.12,wood)
        for y in (9.5,11):
            box(x,y,-28.24,4,.09,.12,wood)
        for s in (-1,1):
            line((x+s*.82,10.3,-28.18),(x,9.52,-28.18),.08,red)
            line((x+s*.82,10.3,-28.18),(x,11.08,-28.18),.08,red)
    for i in range(5):post(-38.1,2.06+i*.16,-22.38,.35,.16,china,12,.51)
    line((-37,2.18,-22.9),(-35,2.18,-22),.079,gold)
    post(-37,2.06,-22.9,.44,.28,trim,12,.58)
    box(-26,2.06,-22.34,2.35,.11,1.49,dark)
    for j in range(8):
        x=-27+j*.28
        line((x,2.22,-23),(x,2.22,-21.7),.033,gold)
        for b in (-.55,-.36,.15,.36,.55):post(x,2.18,-22.34+b,.108,.13,trim,6)
    kitchen()
    stage()
    # Close the void under the landing behind the throwing line.
    box(23.5,-.4,-33,23,13.4,.4,dark)
    for x in (15.5,22.5):
        box(x,0,-32.73,6.83,2.4,.14,wood)
        screen(x,2.4,-32.58,6.46,5.6)
        box(x,8.05,-32.65,7,.25,.36,trim)
    for x in (12.3,19,26):
        post(x,0,-32.66,.26,12.7,wood)
    box(30,0,-32.55,7,8,.42,wood)
    dartboard(30,3.46,-32)
    box(30,.03,-27.26,4,.035,.15,trim)
    for x in (-24,9):
        for z in (-24,-4):
            base=2.06 if x<0 and z==-24 else 0
            if base:box(x,0,z,2.45,base,2.38,wood)
            pillar(x,z,base,13-base)
            box(x+1.6,12.32,z,3.54,.49,.5,dark)
            lantern(x+3.1,8.5,z,.72,hook=12.5)
def gallery_rails():
    for a,b in [(-55,-24),(9,55)]:rail(a,-3,b,-3,13)
    for x in (-24,9):rail(x,-24,x,-3,13)
    rail(-24,-24,9,-24,13)
    # Guards across the stair well, leaving the east landing open.
    rail(-55,-33,12,-33,13)
    rail(-55,-52,-55,-3,13)
    rail(55,-52,55,-3,13)

def loft():
    runner(37,-37.4,13,7,9,indigo)
    runner(18,-16.5,13,5,21,0x762727)
    # Close the linen store with matching lattice doors instead of an
    # invisible wall in front of the shelves.
    for x in (-48,-42,-36):
        screen(x,13,-5.7,5.8,6.6)
    box(-42,19.6,-5.7,18.3,.32,.5,wood)
    for x in (-51,-33):
        post(x,13,-5.7,.24,7,red)
        box(x,19.62,-6.05,.38,.28,1.15,wood)
        lantern(x,18.1,-6.5,.5,True,hook=19.74)
    for x,z in [(47,-21),(47,-10),(-37,-22)]:
        # A paired screen with an open centre lets the server reach the mat.
        box(x,19,z-3.86,12,.54,.67,wood)
        for s in (-1,1):
            curtain(x+s*5.5,13,z+3.3,-s,6.8)
            post(x+s*5.65,13,z+3.3,.22,7,wood)
            screen(x+s*3.94,13,z-3.86,3.8,6)
            box(x+s*4.5,19.54,z-.28,.48,.42,7.57,wood)
            lantern(x+s*4.5,18.1,z,.48,hook=19.68)
            cushion(x+s*3.78,z,13)
        box(x,19.65,z+3.3,12,.44,.41,wood)
        box(x,13,z,5.2,.92,3.6,wood)
        box(x,13.92,z,5.6,.23,4,oak)
        jug(x,14.15,z,.57,china)
        candle(x+1.95,14.15,z)
    cabinet(-43,13,-12)
    for j in range(5):
        jar(-49+j*2.8,13,-7,1)
        box(-35,13+j*.43,-10,3.68,.41,2.8,china if j%2 else indigo)
def rooms(upper):
    def boards(a,b,c,d,h):
        box((a+b)/2,h-.6,(c+d)/2,b-a,.55,d-c,dark)
        # Stagger the short lengths. Full-width boards stretch the grain
        # and miss a whole row of baked lantern pools.
        for j in range(c,d,2):
            p=a
            while p<b:
                q=min(b,p+(9 if p==a and j%4<2 else 16))
                if b-q<4:q=b
                box((p+q)/2,h-.28,j+min(2,d-j)/2,q-p-.018,.28,min(2,d-j)-.036,shade(oak,rng.uniform(.83,1.08)))
                p=q
    box(0,-38,-28.75,112,37.4,51.5,stone)
    # Street paving ends at -55. Keep the sill flush without coplanar faces.
    boards(-55,56,-33,-3,0)
    boards(-56,-14,-54,-33,0)
    boards(12,56,-54,-33,13)
    # Retain the outdoor threshold and river tables in the cutaway.
    pier_and_docks(veranda_only=True)
    veranda_board()
    terrace()
    courtyard()
    # The upper cutaway includes the real hall below the three-sided gallery.
    hall()
    gallery_rails()
    for x in (-24,9):
        box(x,11.8,-13.5,1.1,1.2,21,wood)
        box(x,12.6,-13.5,1.2,.17,21,trim)
    box(-7.5,11.8,-24,33,1.2,1.05,wood)
    box(-7.5,12.6,-24,33,.17,1.2,trim)
    for x in (-55,55):
        for z in (-10,-23):
            pillar(x,z,0,13)
        box(x,12.1,-16.5,1.32,.9,15,wood)
    for z in (-10,-23):
        box(0,12.1,z,110,.9,.72,wood)
        for x in (-24,9):
            for d in (-1,1):
                line((x,10,z),(x+d*3,12.2,z),.26,trim)
    for a,b in [(-55,-24),(9,55)]:
        box((a+b)/2,11.8,-3,b-a,1.2,1.14,wood)
        box((a+b)/2,11.8,-33,b-a,1.2,.96,wood)
    for x in (-55,55):
        box(x,11.8,-27.5,1,1.2,49,wood)
        for z in (-52,-33):pillar(x,z,0,13)
    box(-7.5,11.8,-33,33,1.2,.96,wood)
    for a,b in [(-55,6),(22,55)]:
        box((a+b)/2,0,-3.15,b-a,2.1,.42,dark)
    for x in (6,22):pillar(x,-3,0,13)
    box(14,12.15,-3,16,.85,.82,wood)
    if upper:
        for a,b,c,d in [(-56,-24,-33,-3),(9,56,-33,-3),(-24,9,-33,-24)]:
            boards(a,b,c,d,13)
        loft()
    else:
        # Show the balcony rim, keeping the camera opening over the tables.
        for a,b,c,d in [(-56,-54,-53,-3),(54,56,-33,-3),(-54,12,-33,-31),
                        (-54,-24,-5,-3),(9,54,-5,-3),(-26,-24,-24,-5),
                        (9,11,-24,-5),(-26,11,-26,-24)]:
            boards(a,b,c,d,13)
    for y in [0]:
        for a,b in [(-55,6),(22,55)]:
            rail(a,-3,b,-3,y)
        for a,b in [(-52,-21),(-13,-3)] if y==0 else [(-52,-3)]:
            rail(-55,a,-55,b,y)
        rail(55,-52,55,-3,y)
    # Match the continuous walking grade (rise 13 in 26). Brass nosings
    # and end stringers mark the courses without protruding through feet.
    for j in range(26):
        a=-14+j
        def slope(u,z):return (a+u,(j+u)*.5,z)
        grain=.012+.42*((j*17)%29)/29
        for z in (-48,-42):
            for u,v,c in ((0,.145,trim),(.145,.97,shade(oak,.96+.05*(j%3))),(.97,1,dark)):
                tread_grain[len(faces)]=(a,grain)
                face(c,slope(u,z),slope(u,z+6),slope(v,z+6),slope(v,z))
        # Recessed side aprons close the old opening beneath the narrower run.
        for start,end in ((-53,-48),(-36,-33)):
            face(dark,slope(0,start),slope(0,end),slope(1,end),slope(1,start))
        for z in (-53,-33):
            face(wood,(a,-1,z),(a+1,-1,z),slope(1,z),slope(0,z))
    for z in (-53,-33):
        line((-14,-.37,z),(12,12.63,z),.32,trim)
    box(34,-.6,-43.05,44,13,20.1,dark)
    # Both landings stay open. Shoes and capped newels end at the grade breaks.
    for z in (-48,-36):
        for offset,radius,color in ((.09,.22,dark),(.29,.084,trim),(2.2,.26,trim)):
            line((-14,offset,z),(12,13+offset,z),radius,color)
        for x in range(-14,13,2):
            h=(x+14)*.5
            if x in (-14,12):
                post(x,h,z,.25,2.45,wood,8)
                post(x,h+2.45,z,.3,.22,trim,8,.17)
            else:
                post(x,h,z,.115,2.27,wood)
    box(0,-.56,-54,111.8,25.56,1.5,wood)
    for x in range(-50,51,10):
        h=max(0,min(13,(x+14)*.5))
        screen(x,h+2,-53,8,6)
        if x%20==0:
            box(x,h+9,-51,.64,.41,5,wood)
            line((x,h+7.82,-53.6),(x,h+9.1,-50.68),.16,trim)
            lantern(x,h+7,-49,.67,True,hook=h+9.1)
