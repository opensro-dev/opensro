# Executed in the Black Gull builder's namespace after rooms(upper).
# Keep every piece on a counter, existing table, stove or gallery rail.
def captain_model(x, y, z):
    """A battened-sail river junk on a pair of display cradles."""
    box(x, y, z, 3.8, .09, .92, dark)
    for sign in (-1, 1):
        box(x+sign*.94, y+.09, z, .13, .32, .78, trim)
    sections = [(-1.85,.08,.3),(-1.3,.44,.08),(-.7,.51,0),
                (.92,.46,.02),(1.58,.26,.18),(2,.02,.57)]
    for (a,b,c),(d,e,f) in zip(sections,sections[1:]):
        def corner(t,w,h,i,s):
            return (x+t,y+.27+h+i*.105,z+w*s*(.42+.145*i))
        for side in (-1,1):
            for i,tint in enumerate((iron,wood,red,gold)):
                face(tint,corner(a,b,c,i,side),corner(d,e,f,i,side),
                     corner(d,e,f,i+1,side),corner(a,b,c,i+1,side))
        face(oak,corner(a,b,c,4,-1),corner(a,b,c,4,1),
             corner(d,e,f,4,1),corner(d,e,f,4,-1))
    for i in range(3):
        box(x-1.23,y+.81+i*.17,z,.75-i*.08,.17,.63,wood if i!=1 else linen)
    box(x-1.23,y+1.32,z,.95,.1,.76,slate)
    for u,h,w in [(-1.08,1.35,.67),(-.13,2.14,1.03),(1.07,1.46,.74)]:
        p=x+u
        top=y+1.16+h
        post(p,y+.7,z,.041,h+.83,dark,6,.023)
        face(red,(p,top+.28,z),(p-.56,top+.14,z),(p,top+.07,z))
        def sail(j,k):
            t=j/5
            return (p+w*(k-.19)*(1-.32*t),top-h*(1-t)-k*t*.26,
                    z+.11*sin(t*pi)+.14*k)
        for j in range(5):
            face(linen if j%2 else paper,sail(j,0),sail(j,1),sail(j+1,1),sail(j+1,0))
            line(sail(j,0),sail(j,1),.019,wood)
        line(sail(5,0),sail(5,1),.025,dark)
        for sign in (-1,1):
            line((p,top,z),(p-.32,y+.75,z+.34*sign),.011,dark)


def bamboo_baskets(x,y,z):
    # Stacked steamers with an open top and folded dumplings.
    for i in range(3):
        h=y+i*.42
        post(x,h,z,.76,.41,0xc99653,14)
        for dy in (.02,.32):
            post(x,h+dy,z,.79,.07,0x855228,14)
        for a in range(4):
            box(x+.745*cos(a*pi/2),h,z+.745*sin(a*pi/2),.08,.41,.09,trim)
    post(x,y+1.26,z,.7,.018,0x896132,14)
    for j in range(5):
        a=j*2*pi/5
        u,v=x+.45*cos(a),z+.45*sin(a)
        post(u,y+1.28,v,.19,.16,linen,7,.215)
        post(u,y+1.44,v,.215,.12,paper,7,.07)
        post(u,y+1.56,v,.075,.05,linen,5,.11)


def tally_rack(x,y,z):
    # Two rows of five berth tallies over the bar's back shelving.
    # Gold pips count the bay within each row. Tassel colours mark the rows.
    box(x,y,z,6.6,2.82,.22,indigo)
    for sign in (-1,1):
        box(x+3.33*sign,7.45,z,.17,y+2.89-7.45,.29,wood)
    for h in (0,1.36,2.73):
        box(x,y+h,z+.14,6.86,.125,.23,trim)
    for i in range(10):
        u=x+(i%5-2)*1.25
        h=y+1.37*(i//5)
        box(u,h+.38,z+.23,.68,.77,.13,oak)
        rod((u,h+1.06,z+.29),(u,h+1.06,z+.42),.095,gold,6)
        post(u,h+.13,z+.23,.12,.3,red if i<5 else jade,6,.05)
        for j in range(i%5+1):
            box(u+(j%3-1)*.177,h+.56+.19*(j//3),z+.31,.103,.105,.032,linen)


def weiqi(x,y,z):
    # A corner fight on a travel-size nine-line board.
    box(x,y,z,2.33,.16,2.33,0xe3ae61)
    for j in range(-4,5):
        box(x+j*.246,y+.16,z,.016,.009,1.99,dark)
        box(x,y+.16,z+j*.246,1.99,.008,.016,dark)
    for i,j in [(-2,-2),(2,2),(0,0),(-2,2),(2,-2)]:
        post(x+i*.246,y+.169,z+j*.246,.041,.009,dark,7)
    for tint,stones in [(iron,[(-3,2),(-2,2),(-2,1),(-1,1),(3,-2),(2,-3),(1,-1)]),
                        (china,[(-3,3),(-2,3),(-1,2),(0,1),(2,-2),(1,-2)])]:
        for i,j in stones:
            post(x+i*.246,y+.174,z+j*.246,.114,.068,tint,9,.087)


def ledger(x,y,z):
    box(x,y,z,2.05,.076,1.73,indigo)
    for sign in (-1,1):
        u=x+.46*sign
        box(u,y+.076,z,.906,.05,1.6,paper)
        for j in range(4):
            for k in range(5):
                if j==3 and k>1:continue
                box(u+.26-j*.175,y+.126,z-.54+k*.218,.07+.03*((k+j)%2),.008,.144,iron)
    box(x+.69,y+.129,z+.52,.2,.009,.21,red)
    post(x+1.49,y,z+.59,.28,.115,slate,8)
    post(x+1.49,y+.115,z+.59,.2,.015,iron,8)
    line((x+1.48,y+.15,z+.59),(x+.18,y+.16,z+.78),.047,trim)


captain_model(-42,2.06,-22.34)
tally_rack(-44,8.94,-28.39)
bamboo_baskets(48.56,1.94,-31)
ledger(-31,2.06,-22.38)
if upper:
    # Short end of each low table, clear of the jug and candle.
    weiqi(45.40,14.15,-21)
    ledger(-38.64,14.15,-22)
    bamboo_baskets(45.45,14.15,-10)
